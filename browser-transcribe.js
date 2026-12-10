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

