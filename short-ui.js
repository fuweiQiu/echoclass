import {node,button,link,group,title,panel,date,statusBox,showStatus,controls,choice} from '/engagement-ui.js';
import {fingerprint} from '/video-workbench.js';

const scriptNames={legacy:'舊版腳本',frozen:'證據已凍結，待生成',generated:'待審腳本',changes:'待生成修訂版',approved:'腳本已核准',abandoned:'已放棄'};
const assetNames={uploading:'站內上傳未完成',queued:'等待同步 YouTube',processing:'YouTube 處理中',pending:'預覽就緒，待審核',published:'已發布',returned:'已退回',archived:'已封存'};
const scriptDecisions={approve:'核准',changes:'要求修改',abandon:'放棄'};
const visualNames={title:'用大字呈現主題，保留足夠閱讀時間',highlight:'隨口白逐句標亮教材重點',recap:'以結尾提示卡重述教材觀念'};
const rejectOptions=['內容不正確','聲音問題','畫面品質問題','字幕問題','內容不完整','其他'];
const mimes={mp4:'video/mp4',mov:'video/quicktime',mkv:'video/x-matroska',webm:'video/webm'};
const mb=1024*1024;
const assetURL=(id,part)=>'/api/short-assets/'+encodeURIComponent(id)+'/'+part;
const videoURL=id=>'https://www.youtube.com/watch?v='+encodeURIComponent(id);
const friendlySize=n=>(n/mb).toFixed(1)+' MiB';
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t)%60).padStart(2,'0');
const courseRef=(id,video,time)=>'/?'+new URLSearchParams({course:id,video,t:String(Math.floor(time))});
const external=(text,url)=>{
  const a=link(text,url,'btn secondary');
  a.target='_blank';a.rel='noopener noreferrer';
  return a;
};

export async function renderShortWall(root,{api,user,course,clipId}){
  const heading=title('教學短片','瀏覽已修課程的短影音。');
  if(!user){root.replaceChildren(heading,panel('登入學生帳號',link('登入','#login','btn')));return;}
  if(user.role!=='student'){root.replaceChildren(heading,panel('教學短片',node('p','請以學生身分開啟修課短片。')));return;}
  const grid=node('div',null,'short-wall'),status=statusBox(),more=button('載入更多短片'),dialog=node('dialog',null,'short-dialog');
  more.hidden=true;
  root.replaceChildren(heading,grid,status,more,dialog);
  dialog.addEventListener('close',()=>dialog.replaceChildren());
  dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
  let next=null;
  async function play(id){
    const clip=await api('/api/shorts/'+encodeURIComponent(id));
    if(!root.isConnected)return;
    const frame=node('iframe',null,'short-iframe');
    frame.title=clip.title;frame.src='https://www.youtube-nocookie.com/embed/'+encodeURIComponent(clip.youtube_id)+'?autoplay=1&playsinline=1';
    frame.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.referrerPolicy='strict-origin-when-cross-origin';frame.allowFullscreen=true;
    dialog.replaceChildren(node('h2',clip.title),node('p',clip.course_title,'hint'),frame,
      group(button('關閉',()=>dialog.close()),external('在 YouTube 開啟',videoURL(clip.youtube_id))));
    dialog.showModal();
    void api('/api/short-view',{id,view:crypto.randomUUID()}).catch(()=>{});
  }
  function clipCard(clip){
    const card=node('article',null,'short-card');
    const cover=button('播放 '+clip.title,async()=>{
      cover.disabled=true;
      try{await play(clip.id);}
      catch(error){showStatus(status,error.message,true);}
      finally{cover.disabled=false;}
    });
    cover.className='short-cover';
    const thumbnail=node('img');
    thumbnail.src='https://i.ytimg.com/vi/'+encodeURIComponent(clip.youtube_id)+'/hqdefault.jpg';
    thumbnail.alt='';thumbnail.loading='lazy';
    const label=node('span','播放');
    cover.replaceChildren(thumbnail,label);
    cover.setAttribute('aria-label','播放 '+clip.title);
    card.append(cover,node('h2',clip.title),link(clip.course_title,'#course/'+encodeURIComponent(clip.course_id)),
      node('p',date(clip.published_at),'hint'));
    return card;
  }
  async function load(){
    const params=new URLSearchParams({...course?{course}:{},...next?{cursor:next}:{}});
    const result=await api('/api/shorts?'+params);
    if(!root.isConnected)return;
    grid.append(...result.items.map(clipCard));
    next=result.next;more.hidden=!next;
    showStatus(status,grid.childElementCount?'':next?'這一頁沒有可播放的短片。':'目前沒有可播放的修課短片。');
  }
  more.onclick=async()=>{
    more.disabled=true;
    try{await load();}catch(error){showStatus(status,error.message,true);}
    finally{more.disabled=false;}
  };
  await load();
  if(clipId)try{await play(clipId);}catch(error){showStatus(status,error.message,true);}
}

function setBusy(control,handler,status){
  return async event=>{
    control.disabled=true;showStatus(status,'');
    try{await handler(event);}
    catch(error){showStatus(status,error.message,true);}
    finally{control.disabled=false;}
  };
}

export async function renderShortStudio(root,{api,course,selected}){
  const status=statusBox(),body=node('div',null,'studio-layout');
  root.replaceChildren(status,body);
  let current=selected??'',data;
  let timer;
  const checks=new Map();
  const route=(name,payload)=>api('/api/short-studio',{course_id:course,script_id:current,...payload,action:name});
  async function load(){
    data=await api('/api/short-studio?course='+encodeURIComponent(course));
    if(!root.isConnected)return;
    if(!data.scripts.some(s=>s.id===current))current=data.scripts[0]?.id??'';
    render();
  }
  function act(text,handler,primary=false){
    const element=button(text,null,primary);
    element.onclick=setBusy(element,handler,status);
    return element;
  }
  async function mutate(name,payload){
    const result=await route(name,payload);
    current=result.id??current;
    await load();
  }
  function render(){
    clearTimeout(timer);
    const sidebar=node('div',null,'studio-sidebar'),workspace=node('div',null,'studio-workspace');
    body.replaceChildren(sidebar,workspace);
    const scriptSelect=choice('腳本',data.scripts.map(s=>[s.id,s.title+' · '+scriptNames[s.script_state]]),current);
    scriptSelect.input.onchange=()=>{current=scriptSelect.input.value;showStatus(status,'');render();};
    const topics=choice('候選主題',data.topics.map(t=>[t.question,t.question+' · '+t.people+' 人／'+t.count+' 次']),data.topics[0]?.question);
    const area=panel('腳本與候選主題',scriptSelect.label);
    if(data.topics.length)area.append(topics.label,group(
      act('凍結所選主題',()=>mutate('freeze',{question:topics.input.value}),true),
      act('自動挑選主題',()=>mutate('auto',{}))));
    else area.append(node('p','學生分享提問後，授課教師就能從候選主題選題。','hint'));
    sidebar.append(area);
    const script=data.scripts.find(s=>s.id===current);
    if(!script){workspace.append(panel('腳本工作區',node('p','選擇一個候選主題開始。','hint')));return;}
    const details=node('details');details.append(node('summary','檢視凍結證據'));
    for(const fragment of script.sources){
      details.append(node('p',fragment.text,'plain'));
      if(fragment.video_id)details.append(link('教材 '+(fragment.number??'')+' · '+clock(fragment.start),courseRef(course,fragment.video_id,fragment.start)));
    }
    workspace.append(panel(script.title,node('p',scriptNames[script.script_state],'studio-tag'),details));
    const action=(name,extra={})=>mutate(name,{revision:script.revision,...extra});
    if(script.script_state==='legacy'){
      workspace.append(panel('舊版腳本',node('p',script.script,'plain'),act('依現有教材凍結證據',()=>action('restore'),true)));
    }
    if(['frozen','changes'].includes(script.script_state))workspace.append(panel('生成腳本',
      act(script.script_state==='changes'?'依回饋生成新版本':'生成第一版',()=>action('generate'),true)));
    if(script.versions.length)workspace.append(versionPanel(script));
    if(script.script_state==='generated'){
      const feedback=controls('要修改的內容或敘事方式','textarea');feedback.input.maxLength=800;
      workspace.append(panel('審核腳本',
        group(act('核准目前版本',()=>action('approve'),true),act('放棄主題',async()=>{
          if(confirm('確定放棄這個腳本主題？'))await action('abandon');
        })),
        feedback.label,act('要求修改',()=>{
          if(!feedback.input.value.trim())throw Error('請先填寫修改回饋。');
          return action('changes',{feedback:feedback.input.value});
        })));
    }
    if(script.reviews.length)workspace.append(panel('腳本審核紀錄',...script.reviews.map(r=>
      node('p','第 '+r.version+' 版 · '+scriptDecisions[r.decision]+' · '+(r.reviewer??'')+' · '+date(r.created_at)+(r.feedback?'\n'+r.feedback:''),'plain'))));
    const active=script.assets.some(a=>!['returned','archived'].includes(a.status));
    if(script.script_state==='approved'&&!active)workspace.append(uploadPanel(script));
    if(script.assets.length)workspace.append(panel('成品與審核',...script.assets.map(assetPanel)));
    const processing=data.youtubeEnabled&&script.assets.find(a=>a.status==='processing'&&!a.provider_error);
    if(processing&&(checks.get(processing.id)??0)<12)timer=setTimeout(async()=>{
      if(!body.isConnected||current!==script.id)return;
      checks.set(processing.id,(checks.get(processing.id)??0)+1);
      try{await api(assetURL(processing.id,'sync'),{});await load();}
      catch(error){if(error.status!==409)showStatus(status,error.message,true);}
    },5000);
  }
  function versionPanel(script){
    const options=script.versions.map(v=>[String(v.version),'第 '+v.version+' 版 · '+date(v.created_at)]);
    const select=choice('腳本版本',options,options[0][0]),sceneArea=node('div',null,'studio-scenes');
    const metaphors=choice('視覺呈現',[['highlights','逐句重點卡'],['board','白板板書'],['diagram','簡易圖解']], 'highlights');
    function display(){
      const version=script.versions.find(v=>v.version===Number(select.input.value));
      sceneArea.replaceChildren(...version.storyboard.map((scene,index)=>{
        const shot=node('article',null,'studio-shot');
        shot.append(node('h3','分鏡 '+(index+1)),node('p',visualNames[scene.visual]),
          node('p','口白／字幕　'+scene.quote,'plain'),node('span','教材 '+scene.evidence,'hint'));
        return shot;
      }));
    }
    select.input.onchange=display;display();
    function exportScript(){
      const version=script.versions.find(v=>v.version===Number(select.input.value));
      const lines=[script.title+' · 腳本第 '+version.version+' 版','視覺呈現：'+metaphors.input.selectedOptions[0].textContent];
      for(const [index,scene] of version.storyboard.entries()){
        const source=script.sources.find(item=>item.number===scene.evidence);
        lines.push('', '分鏡 '+(index+1), '畫面：'+visualNames[scene.visual], '口白及字幕：'+scene.quote,
          '教材：'+source.title+' '+clock(source.start)+'–'+clock(source.end));
      }
      return lines.join('\n');
    }
    return panel('腳本版本',select.label,sceneArea,metaphors.label,group(act('複製完整腳本',async()=>{
      await navigator.clipboard.writeText(exportScript());showStatus(status,'已複製腳本。');
    }),act('下載腳本',()=>{
      const address=URL.createObjectURL(new Blob([exportScript()],{type:'text/plain;charset=utf-8'}));
      const download=link('',address);download.download='EchoClass-腳本-v'+select.input.value+'.txt';
      download.click();setTimeout(()=>URL.revokeObjectURL(address),1000);
    })));
  }
  async function uploadAsset(id,file,digest,progress){
    const {chunkSize,numbers}=await api(assetURL(id,'resume'),{fingerprint:digest,size:file.size});
    const uploaded=new Set(numbers),count=Math.ceil(file.size/chunkSize);
    for(let n=1;n<=count;n++){
      if(!uploaded.has(n)){
        const response=await fetch(assetURL(id,'part/'+n),{method:'PUT',body:file.slice((n-1)*chunkSize,n*chunkSize)});
        if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'成品上傳中斷，可選擇原檔續傳。');
      }
      showStatus(progress,'站內上傳 '+n+' ／ '+count+' 段');
    }
    await api(assetURL(id,'complete'),{});
  }
  async function sync(id,retry=false,progress=status){
    for(let operation=0;operation<66;operation++){
      const result=await api(assetURL(id,'sync'),{retry:retry&&operation===0});
      if(result.privacyPending)throw Error('成品已從站內移除，YouTube 隱私設定仍待重試。');
      if(result.status!=='queued')return result;
      showStatus(progress,'正在傳送至 YouTube · '+friendlySize(result.offset??0));
    }
    throw Error('同步尚未完成，可按「繼續同步 YouTube」接續。');
  }
  function uploadPanel(script){
    const name=controls('YouTube 標題','text',script.title),description=controls('YouTube 說明','textarea');
    const video=controls('短片檔案（最多 500 MiB）','file');video.input.accept='.mp4,.mov,.mkv,.webm';
    const synthetic=controls('成品包含 AI 生成畫面或數位分身','checkbox');
    const disclosure=controls('我確認，若使用 AI 畫面或分身，已在全片標示 AI 揭露','checkbox');
    const consent=controls('我確認，若使用教師數位分身，已取得該教師書面同意','checkbox');
    name.input.required=true;name.input.maxLength=100;description.input.maxLength=5000;
    video.input.required=true;disclosure.input.required=true;consent.input.required=true;
    const form=node('form',null,'eng-edit-form'),send=button('上傳成品並送審',null,true),progress=statusBox();
    send.type='submit';
    form.append(video.label,name.label,description.label,synthetic.label,disclosure.label,consent.label,send,progress);
    let uploadID=crypto.randomUUID();
    video.input.onchange=()=>{uploadID=crypto.randomUUID();};
    form.onsubmit=setBusy(send,async event=>{
      event.preventDefault();
      const file=video.input.files[0],mime=mimes[file?.name.split('.').at(-1)?.toLowerCase()];
      if(!mime||!file.size||file.size>500*mb)throw Error('請選擇 500 MiB 以內的 MP4、MOV、MKV 或 WebM。');
      showStatus(progress,'正在辨識這份成品檔案。');
      const digest=await fingerprint(file);
      await route('asset',{id:uploadID,version:script.active_version,mime,size:file.size,fingerprint:digest,title:name.input.value,
        description:description.input.value,synthetic:synthetic.input.checked,disclosure:disclosure.input.checked,consent:consent.input.checked});
      try{
        await uploadAsset(uploadID,file,digest,progress);
        if(data.youtubeEnabled)await sync(uploadID,false,progress);
        await load();showStatus(status,'成品已送審。');
      }catch(error){await load();throw error;}
    },status);
    return panel('上傳成品',
      ...(!data.youtubeEnabled?[node('p','YouTube OAuth 尚未設定。可先完成站內上傳、預覽及審核，待頻道連線並確認可播放後才會發布。','notice')]:[]),form);
  }
  function assetPanel(asset){
    const card=node('article',null,'studio-asset'),controlsRow=group();
    const info=asset.status!=='published'&&asset.decision==='approve'?'審核通過 · '+assetNames[asset.status]:assetNames[asset.status];
    card.append(node('h3',asset.title),node('p','腳本第 '+asset.script_version+' 版 · '+info+' · '+friendlySize(asset.size),'hint'));
    if(asset.provider_error)card.append(node('p',asset.provider_error,'error'));
    if(asset.privacy_pending)card.append(node('p','YouTube 影片仍待轉為私人。','notice'));
    if(asset.reason)card.append(node('p','退回原因 · '+asset.reason,'plain'));
    if(asset.status==='uploading'){
      const file=controls('選取原檔以續傳','file'),progress=statusBox();
      card.append(node('p','站內已上傳 '+friendlySize(asset.uploaded_bytes)+' ／ '+friendlySize(asset.size),'hint'),
        file.label,group(act('續傳成品',async()=>{
          const selectedFile=file.input.files[0];
          if(!selectedFile)throw Error('請先選取原檔。');
          try{
            await uploadAsset(asset.id,selectedFile,await fingerprint(selectedFile),progress);
            if(data.youtubeEnabled)await sync(asset.id,false,progress);
            await load();
          }catch(error){await load();throw error;}
        },true),act('取消上傳',async()=>{
          if(confirm('取消這份尚未完成的成品上傳？')){
            await api(assetURL(asset.id,'cancel'),{});await load();
          }
        })),progress);
      return card;
    }
    if(asset.status!=='archived'){
      const preview=node('details');
      preview.append(node('summary','播放站內預覽'));
      preview.ontoggle=()=>{
        if(!preview.open||preview.querySelector('video'))return;
        const player=node('video',null,'studio-preview');
        player.src=assetURL(asset.id,'preview');player.controls=true;player.playsInline=true;player.preload='metadata';
        preview.append(player);
      };
      card.append(preview);
    }
    if(asset.youtube_id&&!['returned','archived'].includes(asset.status))
      controlsRow.append(external('YouTube 預覽',videoURL(asset.youtube_id)));
    if(data.youtubeEnabled&&(['queued','processing','pending'].includes(asset.status)||asset.privacy_pending))
      controlsRow.append(act(asset.privacy_pending?'重試設為私人':asset.provider_error?'重試 YouTube':'繼續同步 YouTube',async()=>{
        try{await sync(asset.id,Boolean(asset.provider_error));await load();}
        catch(error){await load();throw error;}
      }));
    if(!asset.decision&&['queued','processing','pending'].includes(asset.status)){
      controlsRow.append(act('核准成品',async()=>{
        if(confirm('核准這份成品？影片需經 YouTube 確認能播放後才會發布。')){
          await api(assetURL(asset.id,'decision'),{version:asset.script_version,decision:'approve'});await load();
        }
      },true));
      const reason=choice('退回理由',rejectOptions.map(value=>[value,value]),rejectOptions[0]);
      const details=node('details'),note=controls('補充說明','textarea');note.input.maxLength=700;
      details.append(node('summary','退回成品'),reason.label,note.label,act('確認退回',async()=>{
        if(reason.input.value==='其他'&&!note.input.value.trim())throw Error('選擇其他時請填寫說明。');
        if(confirm('退回成品並通知腳本負責人？')){
          await api(assetURL(asset.id,'decision'),{version:asset.script_version,decision:'reject',
            reason:[reason.input.value,note.input.value.trim()].filter(Boolean).join(' · ')});
          await load();
        }
      }));
      card.append(details);
    }
    if(asset.decision==='approve'&&!['returned','archived'].includes(asset.status))
      controlsRow.append(act('封存成品',async()=>{
        if(confirm('封存後，學生將無法在短影音牆播放這份成品。')){
          await api(assetURL(asset.id,'archive'),{});await load();
        }
      }));
    if(controlsRow.childElementCount)card.append(controlsRow);
    return card;
  }
  await load();
}
