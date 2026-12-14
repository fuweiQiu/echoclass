const MODEL_MODULE='https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
let transcriber;
const clock=seconds=>{
  const ms=Math.max(0,Math.round(seconds*1000));
  const time=[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60];
  return time.map(v=>String(v).padStart(2,'0')).join(':')+','+String(ms%1000).padStart(3,'0');
};
const inWorker=typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope;
if(inWorker)self.onmessage=async({data})=>{
  try{
    const {pipeline,env}=await import(MODEL_MODULE);
    env.allowLocalModels=false;
    env.backends.onnx.wasm.numThreads=1;
    transcriber??=await pipeline('automatic-speech-recognition','Xenova/whisper-tiny',{
      device:'wasm',dtype:'q8',progress_callback:p=>{
        if(p.status==='progress'&&Number.isFinite(p.progress))self.postMessage({status:'載入模型 '+Math.floor(p.progress)+'%'});
      }
    });
    self.postMessage({status:'正在裝置上辨識音訊…'});
    const result=await transcriber(data.samples,{language:'chinese',task:'transcribe',chunk_length_s:25,stride_length_s:4,return_timestamps:true});
    const rows=(result.chunks||[]).map(({timestamp:[start,end],text})=>({
      start,end:end??data.duration,text:text.trim()
    })).filter(r=>r.text&&Number.isFinite(r.start)&&r.end-r.start>.005);
    if(data.raw){self.postMessage({rows});return;}
    if(!rows.length)throw Error('未擷取到有時間碼的語音。');
    self.postMessage({srt:rows.map((r,i)=>[i+1,clock(r.start)+' --> '+clock(r.end),r.text].join('\n')).join('\n\n')});
  }catch(e){self.postMessage({error:e.message});}
};
export async function transcribeFile(file,notify=()=>{}){
  if(file.size>64*1024*1024)throw Error('檔案超過 64 MB，請使用字幕檔。');
  const ctx=new AudioContext({sampleRate:16000});
  let audio;
  try{audio=await ctx.decodeAudioData(await file.arrayBuffer());}
  catch{throw Error('無法解碼此檔音訊，請使用 WAV、MP3 或有 AAC 音軌的 MP4。');}
  finally{await ctx.close();}
  if(audio.duration>300)throw Error('裝置轉錄一次最多 5 分鐘。');
  const samples=new Float32Array(audio.length);
  for(let c=0;c<audio.numberOfChannels;c++){
    const ch=audio.getChannelData(c);
    for(let i=0;i<ch.length;i++)samples[i]+=ch[i]/audio.numberOfChannels;
  }
  const worker=new Worker(import.meta.url,{type:'module'});
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{worker.terminate();reject(Error('轉錄逾時，請使用較短的影音。'));},480000);
    const finish=(fn,value)=>{clearTimeout(timeout);worker.terminate();fn(value);};
    worker.onerror=()=>finish(reject,Error('語音模型載入失敗。'));
    worker.onmessage=({data})=>{
      if(data.status)notify(data.status);
      if(data.error)finish(reject,Error(data.error));
      if(data.srt)finish(resolve,data.srt);
    };
    worker.postMessage({samples,duration:audio.duration},[samples.buffer]);
  });
}

export async function transcribeStoredMedia(url,notify=()=>{}){
  const {Input,ALL_FORMATS,UrlSource,AudioBufferSink}=await import('/media-decoder.js');
  const input=new Input({formats:ALL_FORMATS,source:new UrlSource(new URL(url,location.href).href,{
    requestInit:{credentials:'same-origin'},
    maxCacheSize:12*1024*1024,
    getRetryDelay:attempt=>attempt<3?2**attempt:null,
  })});
  const worker=new Worker(import.meta.url,{type:'module'});
  const rate=16000,windowSeconds=28,rows=[];
  let pending;
  worker.onerror=()=>pending?.reject(Error('語音辨識模型載入失敗。'));
  worker.onmessage=({data})=>{
    if(data.status)notify(undefined,data.status);
    if(data.error)pending?.reject(Error(data.error));
    if(data.rows)pending?.resolve(data.rows);
  };
  async function recognize(samples,length){
    let timer;
    try{
      return await new Promise((resolve,reject)=>{
        pending={resolve,reject};
        timer=setTimeout(()=>reject(Error('單段語音辨識逾時，請重試或匯入字幕。')),180000);
        worker.postMessage({samples,duration:length,raw:true},[samples.buffer]);
      });
    }finally{clearTimeout(timer);pending=null;}
  }
  try{
    const audio=await input.getPrimaryAudioTrack();
    if(!audio)throw Error('影片沒有可讀取的音軌，請匯入字幕。');
    const duration=await input.computeDuration();
    if(!Number.isFinite(duration)||duration<=0||duration>86400)throw Error('無法取得有效影片長度。');
    const sink=new AudioBufferSink(audio);
    let start=0,samples=new Float32Array(rate*windowSeconds),hasAudio=false;
    async function commit(length){
      if(hasAudio&&length>0){
        const parts=await recognize(samples.slice(0,Math.ceil(length*rate)),length);
        for(const part of parts){
          const end=start+Math.min(length,part.end),begin=start+part.start;
          if(end>begin)rows.push({start:begin,end,text:part.text});
        }
      }
      notify(Math.min(99,Math.round((start+length)/duration*100)),'比對與建立時間碼');
      start+=windowSeconds;
      samples=new Float32Array(rate*windowSeconds);
      hasAudio=false;
    }
    for await(const {buffer,timestamp} of sink.buffers()){
      const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i));
      const first=Math.max(0,Math.ceil(timestamp*rate));
      const last=Math.min(Math.ceil(duration*rate),Math.ceil((timestamp+buffer.duration)*rate));
      for(let index=first;index<last;index++){
        while(index>=Math.round((start+windowSeconds)*rate))await commit(windowSeconds);
        const offset=(index/rate-timestamp)*buffer.sampleRate;
        const a=Math.min(buffer.length-1,Math.max(0,Math.floor(offset))),b=Math.min(buffer.length-1,a+1);
        const weight=Math.max(0,Math.min(1,offset-a));
        let value=0;
        for(const channel of channels)value+=(channel[a]*(1-weight)+channel[b]*weight)/channels.length;
        samples[index-Math.round(start*rate)]=value;
        if(Math.abs(value)>.001)hasAudio=true;
      }
    }
    if(hasAudio)await commit(Math.min(windowSeconds,duration-start));
    if(!rows.length)throw Error('未找到可索引的語音，請匯入字幕。');
    if(rows.length>2900)throw Error('辨識片段超過 2900 段，請拆成多個影片或匯入較精簡的字幕。');
    return rows.map((r,i)=>[i+1,clock(r.start)+' --> '+clock(r.end),r.text].join('\n')).join('\n\n');
  }finally{worker.terminate();input.dispose();}
}

