let youtubeReady;
const make=(tag,text)=>Object.assign(document.createElement(tag),text===undefined?{}:{textContent:text});
const clock=seconds=>Math.floor((seconds||0)/60)+':'+String(Math.floor((seconds||0)%60)).padStart(2,'0');

function loadYoutube(){
 if(window.YT?.Player)return Promise.resolve(window.YT);
 if(!youtubeReady)youtubeReady=new Promise((resolve,reject)=>{
  const script=make('script');
  script.src='https://www.youtube.com/iframe_api';
  const timer=setTimeout(()=>reject(Error('YouTube 播放器追蹤未能連線。')),12000);
  const previous=window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady=()=>{
   clearTimeout(timer);previous?.();resolve(window.YT);
  };
  script.onerror=()=>{clearTimeout(timer);reject(Error('無法載入 YouTube 播放器追蹤。'));};
  document.head.append(script);
 }).catch(error=>{youtubeReady=null;throw error;});
 return youtubeReady;
}
export function trackPlayback(area,course,video,updated,warn,ended){
 const view=crypto.randomUUID();
 let active=true,resource,iframePlayer,last=null,pending=[],opened=null,sending=false,position=0,duration=0;
 const media=area.querySelector('video');
 const frame=area.querySelector('iframe');
 const request=async data=>{
  const response=await fetch('/api/progress',{method:'POST',headers:{'Content-Type':'application/json'},keepalive:true,
   body:JSON.stringify({course_id:course,video_id:video,view_id:view,...data})});
  const value=await response.json();
  if(!response.ok)throw Error(value.error||'進度儲存失敗。');
  return value;
 };
 function sample(){
  if(!resource)return;
  const now=performance.now(),snapshot=resource();
  if(!snapshot.playing||!Number.isFinite(snapshot.duration)||snapshot.duration<1){last=null;return;}
  duration=snapshot.duration;
  position=Math.min(snapshot.position,duration);
  if(!Number.isFinite(position)||position<0)return;
  if(!opened)opened=request({event:'open'}).catch(error=>{opened=null;if(active)warn(error.message);});
  if(last){
   const elapsed=(now-last.at)/1000,difference=position-last.position;
   if(difference>0&&difference<=24&&difference<=elapsed*Math.max(1,snapshot.speed)+0.35){
    const tail=pending.at(-1);
    if(tail&&Math.abs(tail[1]-last.position)<.1&&position-tail[0]<=24)tail[1]=position;
    else pending.push([last.position,position]);
   }
  }
  last={at:now,position};
 }
 async function flush(){
  if(sending||!opened||!pending.length)return;
  sending=true;
  const ranges=pending.splice(0,24);
  let delivered=false;
  try{
   await opened;
   if(!opened){pending.unshift(...ranges);return;}
   const result=await request({event:'tick',duration,position,ranges});
   delivered=true;
   updated(result);
  }catch(error){
   pending.unshift(...ranges);
   if(active)warn(error.message);
  }finally{
   sending=false;
   if(delivered&&pending.length&&(!active||pending.length>24))void flush();
  }
 }
 const sampleTimer=setInterval(sample,900),saveTimer=setInterval(()=>void flush(),5000);
 function reset(){last=null;void flush();}
 function finalSample(){
  if(last&&resource){
   const current=resource();
   // A pause/end event is dispatched after the player's playing flag changes.
   const t=Math.min(current.position,current.duration);
   const elapsed=(performance.now()-last.at)/1000;
   if(Number.isFinite(t)&&t>last.position&&t-last.position<=Math.min(24,elapsed*Math.max(1,current.speed)+.35))
    pending.push([last.position,t]);
  }
  reset();
 }
 function finishPlayback(){finalSample();if(active)ended?.();}
 if(media){
  resource=()=>({playing:!media.paused&&!media.seeking&&!media.ended&&media.readyState>=2,
   duration:media.duration,position:media.currentTime,speed:media.playbackRate});
  media.addEventListener('playing',sample);
  media.addEventListener('pause',finalSample);
  media.addEventListener('ended',finishPlayback);
  media.addEventListener('seeking',reset);
  media.addEventListener('ratechange',reset);
 }else if(frame){
  loadYoutube().then(YT=>{
   if(!active)return;
   iframePlayer=new YT.Player(frame,{events:{
    onReady:()=>{resource=()=>({playing:iframePlayer.getPlayerState()===1,duration:iframePlayer.getDuration(),
     position:iframePlayer.getCurrentTime(),speed:iframePlayer.getPlaybackRate()});sample();},
    onStateChange:e=>{if(e.data===1)sample();else if(e.data===0)finishPlayback();else if(e.data===2)finalSample();else reset();}
   }});
  }).catch(err=>{if(active)warn(err.message);});
 }
 const close=()=>{
  if(!active)return;
  finalSample();active=false;
  clearInterval(sampleTimer);clearInterval(saveTimer);
  removeEventListener('pagehide',close);
  if(iframePlayer?.destroy)try{iframePlayer.destroy();}catch{}
  void flush();
 };
 addEventListener('pagehide',close);
 return close;
}

const guestChats=new Map();
const remember=new Map();
export function mountChat(root,{course,signedIn,api,onSource,shareControl}){
 const header=make('div'),menu=make('select'),newChat=make('button','新對話'),older=make('button','載入更早的訊息');
 const list=root.querySelector('#chat'),form=root.querySelector('#ask'),status=root.querySelector('#askStatus'),field=form.elements.question;
 const counter=make('small','0 / 50');counter.className='hint';counter.setAttribute('aria-hidden','true');field.after(counter);
 header.className='talk-controls';
 for(const button of [newChat,older]){button.type='button';button.className='smallbutton';}
 menu.className='field';menu.setAttribute('aria-label','最近的對話');menu.hidden=!signedIn;
 header.append(menu,newChat);
 list.before(header,older);
 let id=null,messages=[],guestKey=course,hasMore=false,version=0,busy=false,poll;
 const query=(path,extra={})=>path+'?'+new URLSearchParams({course_id:course,...extra}).toString();
 function info(text,error=false){status.hidden=!text;status.className=error?'error':'hint';status.textContent=text;}
 function originalText(source){
  const box=make('p'),text=String(source.text||''),excerpt=String(source.excerpt||'');
  const offset=excerpt?text.indexOf(excerpt):-1;
  if(offset<0){box.textContent=text||'這是早期回答保留的片段。';return box;}
  box.append(document.createTextNode(text.slice(0,offset)),make('mark',excerpt),
   document.createTextNode(text.slice(offset+excerpt.length)));
  return box;
 }
 function evidenceCard(target,index){
  if(target.removed)return make('p',(target.title||'原影片')+' · 內容已下架');
  const card=make('div');card.className='evidence-card';
  const source=make('button','〔'+(target.number||index+1)+'〕 '+clock(target.start)+'–'+clock(target.end)+'　'+(target.title||'參考片段'));
  source.type='button';source.className='ref';source.onclick=()=>onSource(target);
  const transcript=make('details');transcript.append(make('summary','查看逐字稿原文'),originalText(target));
  if(navigator.clipboard){
   const share=make('button','複製時間點連結');share.type='button';share.className='smallbutton';
   share.onclick=async()=>{
    const jump=new URL('/',location.origin);
    jump.search=new URLSearchParams({course,video:target.video_id,t:String(Math.floor(target.start))}).toString();
    try{await navigator.clipboard.writeText(jump.href);info('已複製影片時間點連結。');}
    catch{info('無法寫入剪貼簿，請從影片引用開啟時間點。',true);}
   };
   transcript.append(share);
  }
  card.append(source,transcript);return card;
 }
 function paint(){
  older.hidden=!hasMore;
  const rows=messages.map(message=>{
   const article=make('article');article.className='exchange';
   article.append(make('h3',message.question));
   const completed=message.state==='completed',insufficient=completed&&message.status==='no_match';
   const text=make('p',message.state==='pending'?'正在查找課程片段…':message.state==='failed'?(message.error||'回答未完成。'):(message.answer||''));
   if(message.state==='failed')text.className='error';
   if(completed){
    const tag=make('p',insufficient?'教材證據不足':message.cached?
      (message.match==='similar'?'引用相似常見問題的答案':'引用已核對的常見問題答案'):
      message.mode==='gemini'?'AI 依教材整理':'找到教材依據');
    tag.className=insufficient?'evidence-status no-match':'evidence-status';
    article.append(tag);
   }
   const sharing=completed?shareControl?.(message,{inline:insufficient}):null;
   if(insufficient&&sharing)text.append(' ',sharing);
   article.append(text);
   if(message.state==='failed'&&!['COURSE_ACCESS_DENIED','QUESTION_INVALID','QUESTION_TOO_LONG','QA_DAILY_LIMIT_EXCEEDED'].includes(message.code)){
    const retry=make('button','重新嘗試');retry.className='smallbutton';retry.type='button';
    retry.onclick=()=>void send(message.question,message.id,true);
    article.append(retry);
   }
   const refs=make('div');refs.className='refs';
   const evidence=message.sources||[];
   refs.append(...evidence.slice(0,2).map(evidenceCard));
   if(evidence.length>2){
    const more=make('details');
    more.append(make('summary','顯示更多參考片段（'+(evidence.length-2)+'）'),
      ...evidence.slice(2).map((entry,i)=>evidenceCard(entry,i+2)));
    refs.append(more);
   }
   article.append(refs);
   if(!insufficient&&sharing)article.append(sharing);
   return article;
  });
  list.replaceChildren(...rows);
 }
 older.hidden=true;
 async function choices(){
  if(!signedIn)return [];
  const data=await api(query('/api/conversations'));
  if(!root.isConnected)return [];
  menu.replaceChildren(...data.conversations.map(chat=>{
   const choice=make('option',chat.title);choice.value=chat.id;return choice;
  }));
  if(id)menu.value=id;
  menu.hidden=!data.conversations.length;
  return data.conversations;
 }
 async function start(){
  const active=++version;
  messages=[];hasMore=false;id=null;paint();
  if(!signedIn){guestChats.delete(guestKey);return;}
  const started=await api('/api/conversations',{course_id:course});
  if(active!==version||!root.isConnected)return;
  id=started.id;
  remember.set(course,id);
  await choices();
 }
 async function show(selected,prepend=false){
  const active=++version;
  clearTimeout(poll);
  if(!prepend){id=selected;messages=[];hasMore=false;paint();}
  const cursor=prepend?messages[0]?.cursor:null;
  const data=await api(query('/api/conversation',{id:selected,...(cursor?{before:cursor}:{})}));
  if(!root.isConnected||active!==version)return;
  messages=prepend?[...data.messages,...messages]:data.messages;hasMore=data.hasMore;paint();
  remember.set(course,id);
  if(messages.some(x=>x.state==='pending'))poll=setTimeout(()=>{
   if(root.isConnected)void show(id).catch(e=>info(e.message,true));
  },2500);
 }
 async function send(question,uuid=crypto.randomUUID(),retry=false){
  if(busy||!question)return;
  if(Array.from(question).length>50){info('每則問題最多 50 字。',true);return;}
  busy=true;clearTimeout(poll);
  for(const control of [newChat,menu,older,form.querySelector('button')])control.disabled=true;
  try{
   if(signedIn&&!id)await start();
   const active=id;
   const prior=messages.filter(x=>x.state==='completed');
   const row={id:uuid,question,state:'pending'};
   const index=messages.findIndex(x=>x.id===uuid);
   if(index>=0)messages[index]=row;else messages.push(row);
   paint();info('');field.value='';counter.textContent='0 / 50';
   const data={course_id:course,conversation_id:id,question,request_id:uuid,retry:signedIn&&retry,
    ...(!signedIn?{history:prior.slice(-3).map(x=>({question:x.question}))}:{})};
   let result;
   try{result=await api('/api/ask',data);}
   catch(err){
    if(!data.retry||!/找不到可重試/.test(err.message))throw err;
    result=await api('/api/ask',{...data,retry:false});
   }
   if(!root.isConnected||id!==active)return;
   Object.assign(row,result,{state:result.state||'completed'});
   if(!signedIn)guestChats.set(guestKey,messages.slice(-30));
   if(result.state==='pending')await show(active);
   else{paint();await choices();}
  }catch(err){
   const row=messages.find(x=>x.id===uuid);
   if(row){row.state='failed';row.error=err.message;row.code=err.code;paint();}
   else info(err.message,true);
  }finally{
   busy=false;
   for(const control of [newChat,menu,older,form.querySelector('button')])control.disabled=false;
  }
 }
 field.maxLength=100;
 field.oninput=()=>{counter.textContent=Array.from(field.value).length+' / 50';if(Array.from(field.value).length>50)field.setCustomValidity('最多 50 字');else field.setCustomValidity('');};
 field.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();form.requestSubmit();}});
 form.onsubmit=event=>{event.preventDefault();void send(field.value.trim());};
 menu.onchange=()=>void show(menu.value).catch(e=>info(e.message,true));
 older.onclick=()=>void show(id,true).catch(e=>info(e.message,true));
 newChat.onclick=async()=>{
  newChat.disabled=true;clearTimeout(poll);
  try{await start();info('已開始新對話。');field.focus();}
  catch(e){info(e.message,true);}
  finally{newChat.disabled=false;}
 };
 if(signedIn)void choices().then(items=>{
  const selected=items.find(x=>x.id===remember.get(course))||items[0];
  if(selected){menu.value=selected.id;return show(selected.id);}
 }).catch(e=>info(e.message,true));
 else{messages=guestChats.get(guestKey)||[];paint();}
 return ()=>{clearTimeout(poll);++version;};
}

