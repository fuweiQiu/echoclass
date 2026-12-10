(function managementModule(){
'use strict';
const h=(tag,text,cls)=>{const n=document.createElement(tag); if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
function box(...items){const n=h('div',undefined,'ce-group');n.append(...items.filter(Boolean));return n;}
function card(title,...items){const n=h('section',undefined,'ce-card');n.append(h('h3',title),...items.filter(Boolean));return n;}
function input(label,type='text',value='',required=true){
  const wrap=h('label',undefined,'ce-field');const el=h(type==='textarea'?'textarea':'input');
  if(type!=='textarea')el.type=type;
  if(type!=='file')el.value=value;
  el.required=required;wrap.append(h('span',label),el);return {wrap,el};
}
function select(label,options,value){
  const wrap=h('label',undefined,'ce-field'),el=h('select');
  for(const [v,t] of options){const opt=h('option',t);opt.value=v;el.append(opt);}
  if(value!==undefined)el.value=value;wrap.append(h('span',label),el);return {wrap,el};
}
const fmt=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
async function call(name,data,options){
  const req=options||(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const res=await fetch('/api/manage/'+name,req);
  let result;try{result=await res.json();}catch{throw new Error('伺服器未回傳資料');}
  if(!res.ok)throw new Error(result.error||'操作未完成');return result;
}
function installStyles(){
 if(document.getElementById('ce-author-styles'))return;
 const s=h('style');s.id='ce-author-styles';s.textContent=`
.ce-author{color:#202d33;font:400 1rem/1.6 "Inter","Microsoft JhengHei",sans-serif}
.ce-author button,.ce-author input,.ce-author select,.ce-author textarea{font:inherit}
.ce-author input,.ce-author select,.ce-author textarea{color:#19313b;background:#fff;border:1px solid #afbdc2;border-radius:8px;padding:.62rem .8rem;width:100%;box-sizing:border-box}
.ce-author input[type=file]{padding:.48rem}.ce-author textarea{min-height:5rem;resize:vertical}
.ce-author button{border:1px solid #0c6868;border-radius:8px;background:#0b676a;color:#fff;font-weight:650;padding:.52rem 1rem;cursor:pointer;min-height:42px}
.ce-author button:disabled{opacity:.6;cursor:wait}.ce-author button.secondary{background:#fff;color:#0a5d60;border-color:#adc4c4}
.ce-author button:focus-visible,.ce-author :is(input,textarea,select,a):focus-visible{outline:3px solid #529dae;outline-offset:2px}
.ce-author .ce-rows,.ce-author .ce-field,.ce-author .ce-group{display:grid;gap:.7rem}.ce-author .ce-field{gap:.3rem;color:#34484e;font-size:.94rem}
.ce-author .ce-card{background:#fff;border:1px solid #d8e1e2;border-radius:14px;padding:clamp(.9rem,2vw,1.5rem);min-width:0;margin:0}
.ce-author .ce-card h3{margin:0 0 .8rem;font-size:1.12rem;color:#173941}.ce-author h2{margin:0 0 .25rem;font-size:1.6rem}
.ce-author .ce-buttons{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}.ce-author .ce-tabs{display:flex;flex-wrap:wrap;gap:.35rem;margin:.9rem 0}
.ce-author .ce-row{border-top:1px solid #e4e9e9;padding:.7rem 0;overflow-wrap:anywhere}
.ce-author .ce-row:first-child{border-top:0}.ce-author .ce-note{font-size:.93rem;color:#415860;margin:.3rem 0 .7rem}
.ce-author .ce-state{border-radius:8px;background:#e6f3f0;color:#205951;padding:.5rem .8rem}
.ce-author .ce-state:empty{display:none}.ce-author .ce-error{background:#ffecea;color:#832c27}
.ce-author details{margin:.65rem 0}.ce-author summary{cursor:pointer;color:#0c6467}.ce-author pre{font:inherit;white-space:pre-wrap;color:#213941}.ce-author .ce-courses{display:flex;align-items:end;flex-wrap:wrap;gap:.6rem}.ce-author .ce-courses label{flex:1 1 240px}
`;document.head.append(s);
}
window.renderManage=async function renderManage(container,user){
  installStyles();
  const shell=h('div',undefined,'ce-author ce-rows'),picker=h('div',undefined,'ce-courses'),tabs=h('nav',undefined,'ce-tabs'),notice=h('div',undefined,'ce-state'),body=h('div',undefined,'ce-rows');
  notice.setAttribute('role','status');tabs.setAttribute('aria-label','管理功能');
  container.replaceChildren(shell);shell.append(h('h2',user.role==='admin'?'教務管理':'教師工作台'),picker,tabs,notice,body);
  let courseId='',mode='教材',detail,version=0;
  function message(t,error=false){notice.textContent=t;notice.className='ce-state'+(error?' ce-error':'');}
  function btn(text,act,secondary=false){
    const b=h('button',text,secondary?'secondary':'');b.type='button';
    b.onclick=async()=>{b.disabled=true;message('');try{await act();}catch(e){message(e.message,true);}finally{b.disabled=false;}};return b;
  }
  function form(fields,label,act){const f=h('form',undefined,'ce-group');const b=h('button',label);b.type='submit';f.append(...fields,b);
    f.onsubmit=async e=>{e.preventDefault();b.disabled=true;message('');try{await act();}catch(err){message(err.message,true);}finally{b.disabled=false;}};return f;}
  function toggle(title,...nodes){const d=h('details');d.append(h('summary',title),...nodes);return d;}
  function actions(...buttons){const b=h('div',undefined,'ce-buttons');b.append(...buttons);return b;}
  function row(...nodes){const r=h('div',undefined,'ce-row');r.append(...nodes);return r;}
  const note=t=>h('p',t,'ce-note');
  const next=async text=>{await refresh();message(text);};
  function courseEditor(c){
    const n=input('課程名稱','text',c?.title),desc=input('課程說明','textarea',c?.description,false);
    const pub=select('發布狀態',[['0','草稿'],['1','發布給修課學生']],String(c?.published||0));
    return card(c?'課程設定':'新增課程',form([n.wrap,desc.wrap,pub.wrap],c?'儲存設定':'建立課程',async()=>{
      const v=await call('course',{id:c?.id,title:n.el.value,description:desc.el.value,published:pub.el.value==='1'});
      courseId=v.id;mode='教材';await next('課程已儲存。');
    }));
  }
  async function upload(file,kind){
    if(file.size>64*1024*1024)throw new Error('檔案超過 64 MB，請改用影片網址。');
    const url='upload?course='+encodeURIComponent(courseId)+'&kind='+kind;
    const result=await call(url,undefined,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file});return result.url;
  }
  function files(label,accept){const x=input(label,'file','',false);x.el.accept=accept;return x;}
  const mediaAccept='video/mp4,video/webm,audio/mpeg,audio/mp4,audio/webm,audio/wav';
  async function readCaptions(file){if(!file)return '';if(file.size>2000000)throw new Error('字幕檔上限為 2 MB');return file.text();}
  function lessons(){
    const title=input('教材名稱'),url=input('YouTube 或 HTTPS 影片網址','url','',false),file=files('或上傳影音檔（64 MB 以內）',mediaAccept);
    const sub=files('匯入時間字幕（SRT、VTT）','.srt,.vtt,text/vtt');
    const pasted=input('逐字稿（SRT 或 VTT，可編輯）','textarea','',false);
    const progress=note('首次會下載約 40 MB 的模型及額外執行檔，適合 5 分鐘內的短片。');
    progress.setAttribute('role','status');
    const localTranscribe=btn('在裝置上轉錄',async()=>{
      const clip=file.el.files[0];
      if(!clip)throw new Error('請先選擇裝置上的影音檔。');
      progress.textContent='正在載入語音辨識…';
      try{
        const {transcribeFile}=await import('/browser-transcribe.js');
        pasted.el.value=await transcribeFile(clip,t=>{progress.textContent=t;});
        progress.textContent='轉錄完成，可校對下方逐字稿後再新增教材。';
      }catch(err){progress.textContent='轉錄未完成，可改用 SRT 或 VTT 字幕檔。';throw err;}
    },true);
    const rows=detail.videos.map(v=>{
      const newSub=files('選擇新的字幕檔','.srt,.vtt,text/vtt');
      const controls=form([newSub.wrap],'匯入字幕',async()=>{
        if(!newSub.el.files[0])throw new Error('請選字幕檔');
        const res=await call('captions',{course_id:courseId,video_id:v.id,captions:await readCaptions(newSub.el.files[0])});
        await next('已建立 '+res.segments+' 個可搜尋片段。');
      });
      const auto=v.url.startsWith('/api/manage/media/')?btn('自動轉錄',async()=>{
        message('正在轉錄，請稍候。');const r=await call('transcribe',{course_id:courseId,video_id:v.id});await next('轉錄完成，共 '+r.segments+' 段。');
      },true):null;
      return row(h('strong',v.title),note(v.segment_count?'可供問答 · '+v.segment_count+' 個片段':'等待字幕或語音轉錄'),toggle('管理逐字稿',box(controls,auto)));
    });
    const add=form([title.wrap,url.wrap,file.wrap,sub.wrap,toggle('裝置轉錄或貼上逐字稿',box(progress,localTranscribe,pasted.wrap))],'新增教材',async()=>{
      const f=file.el.files[0];if(!f&&!url.el.value)throw new Error('請提供影片網址或上傳檔案');
      const captions=pasted.el.value.trim()||await readCaptions(sub.el.files[0]);const mediaUrl=f?await upload(f,'lesson'):url.el.value;
      await call('video',{course_id:courseId,title:title.el.value,url:mediaUrl,captions});await next('教材已加入課程。');
    });
    body.append(card('課程教材',...(rows.length?rows:[note('尚未加入教材。')])),card('加入教材',add));
  }
  function roster(){
    const emails=input('學生 Email，可用換行或逗號分隔','textarea');
    const rows=detail.students.map(s=>row(h('strong',s.name),note(s.email),btn('撤銷修課',async()=>{
      if(!confirm('確定撤銷 '+s.name+' 的修課資格？'))return;
      await call('unenroll',{course_id:courseId,user_id:s.id});await next('已撤銷修課資格。');
    },true)));
    const csv=files('從 CSV 讀入 Email','.csv,text/csv');
    csv.el.onchange=async()=>{try{const f=csv.el.files[0];if(!f)return;if(f.size>200000)throw new Error('名單檔案過大');const addresses=(await f.text()).match(/[^\s",;<>@]+@[^\s",;<>@]+/g)||[];emails.el.value=[...new Set(addresses)].join('\n');}catch(e){message(e.message,true);}};
    body.append(card('加入修課學生',note('學生先完成註冊，再用註冊 Email 加入。'),form([emails.wrap,csv.wrap],'加入名單',async()=>{
      const r=await call('enroll',{course_id:courseId,emails:emails.el.value});
      await next('成功比對 '+r.matched+' 位學生。'+(r.missing.length?'查無學生帳號：'+r.missing.join('、'):''));
    })),card('修課名單 · '+rows.length,...(rows.length?rows:[note('目前沒有修課學生。')])));
  }
  function review(){
    const stages={draft:'腳本草稿',returned:'待修改',pending:'等待審核',published:'已發布',archived:'已封存'};
    const topics=detail.topics.map(t=>[t.question,t.question+'（'+t.count+' 次）']);
    const topic=select('學生提問',topics);
    const rows=detail.shorts.map(s=>{
      const src=JSON.parse(s.sources||'[]');
      const sourceRows=src.map((x,i)=>{const v=detail.videos.find(z=>z.id===x.video_id);return note('['+(i+1)+'] '+(v?.title||'課程教材')+' '+fmt(x.start)+'–'+fmt(x.end)+' · '+x.text);});
      const fields=[h('strong',s.title),note(stages[s.status]||s.status),toggle('檢視腳本與來源',h('pre',s.script),...sourceRows)];
      const update=async(action,url)=>{await call('review',{course_id:courseId,id:s.id,action,url});await next('已更新短片狀態。');};
      if(s.url){const a=h('a','開啟影片預覽');a.href=s.url;a.target='_blank';a.rel='noopener noreferrer';fields.push(a);}
      if(['draft','returned'].includes(s.status)){
        const url=input('成品影片網址','url','',false),file=files('或上傳成品',mediaAccept);
        fields.push(toggle('提交短片成品',form([url.wrap,file.wrap],'送出審核',async()=>{
          if(!file.el.files[0]&&!url.el.value)throw new Error('請提供短片檔案或網址');
          await update('submit',file.el.files[0]?await upload(file.el.files[0],'short'):url.el.value);
        })));
      }else if(s.status==='pending')fields.push(actions(btn('審核通過並發布',()=>update('approve')),btn('退回修改',()=>update('reject'),true)));
      else if(s.status==='published')fields.push(btn('封存短片',()=>update('archive'),true));
      return row(...fields);
    });
    body.append(card('從學生提問製作短片',topics.length?form([topic.wrap],'建立短片腳本',async()=>{
      await call('script',{course_id:courseId,question:topic.el.value});await next('已建立腳本及引用片段。');
    }):note('學生開始提問後，這裡會列出候選主題。')),card('腳本與短片',...(rows.length?rows:[note('尚無腳本。')])));
  }
  async function administration(){
    const data=await call('admin'),a=input('公告標題'),b=input('公告內容','textarea');
    const roleLabel={student:'學生',teacher:'教師',admin:'管理員'};
    const accounts=data.users.map(u=>{
      const role=select('角色',Object.entries(roleLabel),u.role);
      return row(h('strong',u.name),note(u.email+' · '+roleLabel[u.role]),u.role==='admin'?note('管理員帳號'):toggle('變更權限',form([role.wrap],'儲存權限',async()=>{
        if(!confirm('將 '+u.name+' 的角色設為'+roleLabel[role.el.value]+'？'))return;
        await call('role',{id:u.id,role:role.el.value});await next('帳號權限已更新。');
      })));
    });
    const reports=data.reports.map(r=>{
      const status=select('處理進度',[['open','待處理'],['processing','處理中'],['closed','已結案']],r.status);
      return row(h('strong',r.name),note(r.description),form([status.wrap],'更新進度',async()=>{
        await call('report-status',{id:r.id,status:status.el.value});await next('已更新回報。');
      }));
    });
    return [card('全站統計',note(`${data.stats.users} 個帳號　${data.stats.courses} 門課程　${data.stats.videos} 支教材　${data.stats.questions} 則提問`)),card('發布公告',form([a.wrap,b.wrap],'發布給全站',async()=>{
      await call('announce',{title:a.el.value,body:b.el.value});await next('公告已發布。');
    })),card('帳號與權限',...accounts),card('問題回報',...(reports.length?reports:[note('沒有待查閱的回報。')]))];
  }
  async function refresh(){
    const token=++version;const courses=await call('courses');if(token!==version)return;
    if(!courses.some(c=>c.id===courseId))courseId=courses[0]?.id||'';
    const choice=select('目前課程',courses.map(c=>[c.id,c.title+(c.published?'':'（草稿）')]),courseId);
    choice.el.onchange=async()=>{courseId=choice.el.value;mode='教材';try{await refresh();}catch(e){message(e.message,true);}};
    picker.replaceChildren(...(courses.length?[choice.wrap]:[]),btn('新增課程',()=>{mode='新增';return refresh();}));
    const views=[...(courseId?['教材','修課名單','教學短片','課程設定']:[]),...(user.role==='admin'?['全站管理']:[])];
    tabs.replaceChildren(...views.map(v=>btn(v,()=>{mode=v;return refresh();},v!==mode)));
    body.replaceChildren();
    if(mode==='全站管理'){const nodes=await administration();if(token===version)body.append(...nodes);return;}
    if(!courseId||mode==='新增'){body.append(courseEditor());return;}
    const d=await call('detail?course='+encodeURIComponent(courseId));if(token!==version)return;detail=d;
    if(mode==='修課名單')roster();else if(mode==='教學短片')review();else if(mode==='課程設定')body.append(courseEditor(detail.course));else lessons();
  }
  try{await refresh();}catch(e){message(e.message,true);}
};
})();

