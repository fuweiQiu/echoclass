const ENDPOINT='/api/manage/video-jobs/';
const CHUNK=8*1024*1024,LIMIT=500*1024*1024;
const localTasks=new Map();
const courseTasks=new Map();
const browserProcessing=new Map();
const hostedProcessing=new Map();
const listeners=new EventTarget();
const elements=(tag,text)=>Object.assign(document.createElement(tag),text===undefined?{}:{textContent:text});
const formatSize=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.round(n/1024)+' KB';
const emit=()=>listeners.dispatchEvent(new Event('change'));
async function call(action,data){
  const res=await fetch(ENDPOINT+action,data===undefined?undefined:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  });
  const result=await res.json().catch(()=>({error:'伺服器連線中斷。'}));
  if(!res.ok)throw Object.assign(Error(result.error||'操作未完成。'),{status:res.status});
  return result;
}
async function uploadPart(id,index,blob){
  const res=await fetch(ENDPOINT+'part?id='+encodeURIComponent(id)+'&number='+index,{
    method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:blob
  });
  if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'上傳中斷，請續傳。');
}
export async function fingerprint(file){
  const hashes=new Uint8Array(Math.ceil(file.size/CHUNK)*32);
  for(let offset=0,i=0;offset<file.size;offset+=CHUNK,i++){
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await file.slice(offset,offset+CHUNK).arrayBuffer()));
    hashes.set(hash,i*32);
  }
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',hashes)),b=>b.toString(16).padStart(2,'0')).join('');
}
async function upload(job,file,knownFingerprint){
  const id=job.id;
  if(localTasks.has(id))return;
  localTasks.set(id,'讀取已上傳的分段…');emit();
  let authorized=false;
  let finished=false;
  try{
    const digest=knownFingerprint||await fingerprint(file);
    if(digest!==job.fingerprint||file.size!==job.size)throw Error('選擇的檔案與原檔不同，請重新選擇。');
    const result=await call('upload-state',{id,fingerprint:digest});
    authorized=true;
    if(result.uploaded){finished=true;return;}
    const saved=new Set(result.numbers),count=Math.ceil(file.size/CHUNK);
    for(let index=1;index<=count;index++){
      if(!saved.has(index))await uploadPart(id,index,file.slice((index-1)*CHUNK,index*CHUNK));
      localTasks.set(id,'已上傳 '+index+' / '+count+' 段');emit();
    }
    await call('uploaded',{id});
    finished=true;
  }catch(err){
    if(authorized)await call('upload-failed',{id,error:err.message}).catch(()=>{});
    throw err;
  }finally{
    localTasks.delete(id);emit();
    if(finished&&job.course_id)void drive(job.course_id);
  }
}
async function process(job,captionFile){
  if(localTasks.has(job.id))return;
  localTasks.set(job.id,'正在取得處理工作…');emit();
  let token,timer,percentage=0;
  try{
    const claim=await call('claim',{id:job.id});
    token=claim.token;
    timer=setInterval(()=>{void call('heartbeat',{id:job.id,token,progress:percentage}).catch(()=>{});},15000);
    if(claim.source==='youtube'&&!captionFile){
      localTasks.set(job.id,'正在讀取影片字幕…');emit();
      await call('youtube-captions',{id:job.id,token});
      return;
    }
    let captions;
    if(captionFile){
      if(captionFile.size>2000000)throw Error('字幕檔不可超過 2 MB。');
      captions=new TextDecoder('utf-8',{fatal:true}).decode(await captionFile.arrayBuffer());
    }else{
      const browser=await import('/browser-transcribe.js');
      captions=await browser.transcribeStoredMedia(claim.url,(percent,label)=>{
        if(typeof percent==='number')percentage=percent;
        localTasks.set(job.id,label+' · '+percentage+'%');emit();
      });
    }
    await call('complete',{id:job.id,token,captions});
  }catch(err){
    if(token)await call('process-failed',{id:job.id,token,error:err.message}).catch(()=>{});
    throw err;
  }finally{clearInterval(timer);localTasks.delete(job.id);emit();}
}
async function drive(course){
  if(courseTasks.has(course))return;
  courseTasks.set(course,true);
  try{
    while(true){
      const {batches}=await call('list?course='+encodeURIComponent(course));
      const jobs=batches.flatMap(batch=>batch.jobs);
      const queued=browserProcessing.get(course)!==false&&jobs.find(job=>job.status==='queued'&&!localTasks.has(job.id)&&!manual.has(job.id));
      if(queued){
        try{await process(queued);}
        catch{
          const updated=await call('list?course='+encodeURIComponent(course));
          if(updated.batches.some(b=>b.jobs.some(j=>j.id===queued.id&&j.status==='queued')))break;
        }
        // Refresh from the server after each item. Another tab may have won its lease.
        continue;
      }
      const mirror=!hostedProcessing.get(course)&&jobs.find(job=>job.status==='completed'&&job.uploaded_at&&job.mirror_status==='pending'&&!localTasks.has(job.id));
      if(mirror){
        const result=await call('mirror',{id:mirror.id}).catch(()=>null);
        emit();
        if(result)continue;
      }
      break;
    }
  }catch{}finally{courseTasks.delete(course);emit();}
}
const manual=new Set();
function action(text,handle,error){
  const b=elements('button',text);b.type='button';
  b.onclick=async()=>{
    b.disabled=true;error.textContent='';
    try{await handle();}
    catch(e){error.textContent=e.message;}
    finally{b.disabled=false;}
  };
  return b;
}
const statusLabel={uploading:'上傳中',queued:'待處理',processing:'處理中',completed:'完成',failed:'失敗'};
function jobCard(job,course,refresh){
  const item=elements('li');item.className='ce-row';
  const name=elements('strong',job.title);
  const status=elements('div',statusLabel[job.status]);
  const details=elements('p',job.error||localTasks.get(job.id)||'');
  const progress=elements('progress');
  progress.max=100;
  progress.value=job.uploaded_at&&job.status==='queued'?100:job.status==='uploading'||job.failure_stage==='upload'?
    Math.round(100*job.received/job.size):job.progress;
  progress.setAttribute('aria-label',job.title+'的進度');
  const error=elements('p');
  error.className='ce-error';error.setAttribute('role','status');
  item.append(name,status,progress);
  if(job.size)item.append(elements('small',formatSize(job.received)+' / '+formatSize(job.size)));
  item.append(details,error);
  if(job.source==='file'&&!job.uploaded_at&&!localTasks.has(job.id)&&
     (job.status==='uploading'||job.failure_stage==='upload')){
    const file=elements('input');file.type='file';file.setAttribute('aria-label','重新選擇 '+job.title);
    item.append(file,action('續傳這支影片',async()=>{
      if(!file.files[0])throw Error('請先重新選擇同一個檔案。');
      await upload({...job,course_id:course},file.files[0]);await refresh();
    },error));
  }
  if(job.failure_stage==='processing'||(job.status==='queued'&&!localTasks.has(job.id))){
    const file=elements('input');file.type='file';file.accept='.srt,.vtt,text/vtt';
    file.setAttribute('aria-label',job.title+' 的字幕檔');
    item.append(file,action('使用字幕完成處理',async()=>{
      if(!file.files[0])throw Error('請先選擇 UTF-8 SRT 或 VTT。');
      manual.add(job.id);
      try{
        const chosen=file.files[0];
        if(job.status==='failed')await call('retry',{id:job.id});
        await process(job,chosen);
      }finally{manual.delete(job.id);await refresh();}
    },error));
    if(job.status==='failed')item.append(action('只重試這支影片',async()=>{
      await call('retry',{id:job.id});await refresh();void drive(course);
    },error));
  }
  if(job.mirror_status!=='off'){
    item.append(elements('p','YouTube 上傳 · '+({pending:'等待上傳',uploading:'上傳中',failed:'失敗',completed:'已完成'}[job.mirror_status]||job.mirror_status)+
      ' · '+formatSize(job.mirror_offset)+' / '+formatSize(job.size)+(job.mirror_error?' · '+job.mirror_error:'')));
    if(job.mirror_url){
      const a=elements('a','查看 YouTube 影片');a.href=job.mirror_url;a.target='_blank';a.rel='noopener noreferrer';item.append(a);
    }
    if(job.mirror_status==='failed'||(job.mirror_status==='uploading'&&!courseTasks.has(course)))
      item.append(action('重試 YouTube 上傳',async()=>{
        const outcome=await call('mirror',{id:job.id,retry:true});
        await refresh();if(outcome.status==='failed')throw Error(outcome.error);
        void drive(course);
      },error));
  }
  return item;
}

export async function renderVideoWorkbench(root,course){
  const list=elements('div'),form=elements('form'),error=elements('p');
  list.className='ce-rows';form.className='ce-group';error.setAttribute('role','status');error.className='ce-error';
  const files=elements('input');files.type='file';files.multiple=true;
  files.accept='.mp4,.m4v,.webm,.mov,.mkv,.m4a,.mp3,.wav';
  const urls=elements('textarea');urls.rows=3;
  urls.placeholder='每行一個 YouTube 網址，或「影片名稱 | 網址」';
  const mirror=elements('input');mirror.type='checkbox';mirror.style.width='auto';
  const auto=elements('input');auto.type='checkbox';auto.style.width='auto';
  const preference='echo-video-local-'+course;
  const processingInfo=elements('p');
  browserProcessing.set(course,false);
  auto.onchange=()=>{
    localStorage.setItem(preference,auto.checked?'on':'off');
    browserProcessing.set(course,auto.checked);
    if(auto.checked)void drive(course);
  };
  const autoLabel=elements('label',' 使用此瀏覽器自動處理待處理的影片');
  autoLabel.prepend(auto);
  const submit=elements('button','建立批次並上傳');submit.type='submit';
  const submitState=elements('p');submitState.setAttribute('role','status');
  function wrap(label,field){const box=elements('label',label);box.className='ce-field';box.append(field);return box;}
  const mirrorLabel=elements('label',' 同時以不公開方式上傳至學校或教師的 YouTube 頻道');
  mirrorLabel.prepend(mirror);mirrorLabel.hidden=true;
  const top=elements('section');top.className='ce-card';
  top.append(elements('h3','加入影片與追蹤批次'),
    elements('p','每批最多 10 支，單支最多 500 MB。不合格的檔案會逐支標示原因。'),processingInfo,form);
  form.append(wrap('本機影音檔',files),wrap('YouTube 連結',urls),autoLabel,mirrorLabel,submit,submitState,error);
  const out=elements('section');out.className='ce-card';out.append(elements('h3','批次進度'),list);
  root.replaceChildren(top,out);
  let refreshing=false,displayed='',timer;
  async function refresh(){
    if(!root.isConnected||refreshing)return;
    refreshing=true;
    try{
      const result=await call('list?course='+encodeURIComponent(course));
      mirrorLabel.hidden=!result.youtubeEnabled;
      if(hostedProcessing.get(course)!==result.backgroundEnabled||!processingInfo.textContent){
        hostedProcessing.set(course,result.backgroundEnabled);
        const setting=localStorage.getItem(preference);
        auto.checked=setting?setting==='on':!result.backgroundEnabled;
        browserProcessing.set(course,auto.checked);
        processingInfo.textContent=result.backgroundEnabled?'成品上傳完畢後會進入雲端轉錄佇列，可以關閉分頁。':
          '可在此瀏覽器轉錄，或啟動獨立執行器。中斷上傳可重新選擇原檔續傳。';
      }
      if(list.contains(document.activeElement))return;
      const signature=JSON.stringify(result.batches)+JSON.stringify([...localTasks]);
      if(displayed===signature)return;
      displayed=signature;
      const nodes=result.batches.map(batch=>{
        const detail=elements('details');
        detail.open=true;
        const counts=Object.entries(statusLabel).map(([state,label])=>[label,batch.jobs.filter(j=>j.status===state).length]).filter(([,count])=>count);
        const summary=elements('summary',batch.created_at+' · '+counts.map(([label,count])=>label+' '+count).join('、'));
        const jobs=elements('ul');jobs.style.listStyle='none';jobs.style.padding='0';
        jobs.append(...batch.jobs.map(job=>jobCard(job,course,refresh)));
        detail.append(summary,jobs);return detail;
      });
      list.replaceChildren(...(nodes.length?nodes:[elements('p','這門課還沒有批次。')]));
    }finally{refreshing=false;}
  }
  const onRefresh=()=>{void refresh().catch(()=>{});};
  listeners.addEventListener('change',onRefresh);
  timer=setInterval(()=>{
    if(root.isConnected)onRefresh();
    else{clearInterval(timer);listeners.removeEventListener('change',onRefresh);}
  },2200);
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;error.textContent='';
    try{
      const chosen=Array.from(files.files);
      const links=urls.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
      if(chosen.length+links.length<1||chosen.length+links.length>10)throw Error('請選擇 1 至 10 支影片。');
      const inputs=[];
      for(const file of chosen){
        let digest='';
        if(file.size>0&&file.size<=LIMIT&&/\.(mp4|m4v|mov|mkv|webm|mp3|m4a|wav)$/i.test(file.name)){
          submitState.textContent='正在辨識 '+file.name+' 的檔案內容…';
          digest=await fingerprint(file).catch(()=> '');
        }
        inputs.push({title:file.name.replace(/\.[^.]+$/,'')||file.name,source:'file',name:file.name,size:file.size,fingerprint:digest});
      }
      inputs.push(...links.map((line,i)=>{
        const separator=line.indexOf('|');
        const title=separator>0?line.slice(0,separator).trim():null;
        const url=separator>0?line.slice(separator+1).trim():line;
        return {title:title||'YouTube 影片 '+(i+1),url,source:'youtube'};
      }));
      const batch=await call('create',{id:crypto.randomUUID(),course_id:course,mirror:mirror.checked,items:inputs});
      files.value='';urls.value='';submitState.textContent='批次已建立。單支影片失敗可分別重試。';
      await refresh();void drive(course);
      for(let index=0;index<chosen.length;index++){
        if(batch.jobs[index].status!=='uploading')continue;
        try{await upload({...batch.jobs[index],course_id:course},chosen[index],inputs[index].fingerprint);}
        catch(e){error.textContent=e.message;}
      }
    }catch(e){error.textContent=e.message;}
    finally{submit.disabled=false;onRefresh();void drive(course);}
  };
  await refresh();void drive(course);
}

