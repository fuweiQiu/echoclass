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
async function call(name,data){
  const req=data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};
  const res=await fetch('/api/manage/'+name,req);
  let result;try{result=await res.json();}catch{throw new Error('伺服器未回傳資料');}
  if(!res.ok)throw new Error(result.error||'操作未完成');return result;
}
const courseSubjects=[
  ['database',/資料庫|\bSQL\b|database/i],
  ['statistics',/統計|資料分析|數據|statistics/i],
  ['code',/Python|程式|programming/i],
  ['media',/媒體|查證|media/i],
];
function courseIcon(subject){
  const icon=h('div',undefined,'course-banner-icon');
  const mark=h('span',subject==='code'?'</>':undefined,'course-banner-mark');
  icon.setAttribute('aria-hidden','true');
  if(subject==='statistics')mark.append(h('i'),h('i'),h('i'));
  icon.append(mark);
  return icon;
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
.ce-author details{margin:.65rem 0}.ce-author summary{cursor:pointer;color:#0c6467}.ce-author pre{font:inherit;white-space:pre-wrap;color:#213941}
`;document.head.append(s);
}
window.renderManage=async function renderManage(container,user,selection={}){
  installStyles();
  const shell=h('div',undefined,'ce-author ce-rows'),picker=h('section',undefined,'course-banner'),tabs=h('nav',undefined,'ce-tabs'),notice=h('div',undefined,'ce-state'),body=h('div',undefined,'ce-rows');
  picker.setAttribute('aria-label','目前課程與切換');
  notice.setAttribute('role','status');tabs.setAttribute('aria-label','管理功能');
  container.replaceChildren(shell);shell.append(h('h2',user.role==='admin'?'教務管理':'教師工作台'),picker,tabs,notice,body);
  let courseId=selection.courseId||'',mode=selection.shortId?'教學短片':'教材',detail,version=0,teachers=[];
  const courseStates=['草稿','已發布','封存'];
  const courseValues=['draft','published','archived'];
  function message(t,error=false){notice.textContent=t;notice.className='ce-state'+(error?' ce-error':'');}
  function btn(text,act,secondary=false){
    const b=h('button',text,secondary?'secondary':'');b.type='button';
    b.onclick=async()=>{b.disabled=true;message('');try{await act();}catch(e){message(e.message,true);}finally{b.disabled=false;}};return b;
  }
  function renderCourseBanner(courses){
    const restoreFocus=picker.querySelector('select')===document.activeElement;
    const course=mode==='新增'?null:courses.find(item=>item.id===courseId);
    const subject=courseSubjects.find(([,pattern])=>pattern.test(course?.title||''))?.[0]||'general';
    const identity=h('div',undefined,'course-banner-identity');
    const heading=h('div',undefined,'course-banner-heading');
    const label=h('div',undefined,'course-banner-label');
    if(course){
      label.append(h('span','目前課程'),h('span',courseStates[course.published],'course-banner-status'));
      heading.append(label);
    }
    heading.append(h('h3',course?.title||(mode==='新增'?'新增課程':'尚未建立課程')));
    identity.append(courseIcon(subject),heading);

    const controls=h('div',undefined,'course-banner-controls');
    const options=courses.map(c=>[
      c.id,c.title+'（'+courseStates[c.published]+'）'+(user.role==='admin'&&c.teacher_name?' · '+c.teacher_name:''),
    ]);
    if(!course)options.unshift(['','選擇既有課程']);
    let choice;
    if(courses.length){
      choice=select('切換課程',options,course?.id||'');
      if(!course)choice.el.options[0].disabled=true;
      choice.el.onchange=async()=>{
        courseId=choice.el.value;
        mode='教材';
        message('');
        renderCourseBanner(courses);
        try{await refresh();}catch(e){message(e.message,true);}
      };
      controls.append(choice.wrap);
    }
    if(courses.length&&mode!=='新增'){
      controls.append(btn('新增課程',()=>{
        mode='新增';
        renderCourseBanner(courses);
        return refresh();
      },true));
    }
    picker.dataset.subject=subject;
    picker.replaceChildren(identity,controls);
    if(restoreFocus)choice?.el.focus({preventScroll:true});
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
    n.el.maxLength=150;desc.el.maxLength=3000;
    const pub=select('課程狀態',courseValues.map((value,i)=>[value,courseStates[i]]),courseValues[c?.published??0]);
    let owner;
    if(user.role==='admin'){
      const options=[['','目前管理員代管'],...teachers.map(t=>[t.id,t.name+'（'+t.email+'）'])];
      if(c?.teacher_id&&c.teacher_id!==user.id&&!teachers.some(t=>t.id===c.teacher_id))
        options.push([c.teacher_id,'保留原授課者']);
      owner=select('授課教師',options,c?.teacher_id===user.id?'':c?.teacher_id);
    }
    const edit=card(c?'課程設定':'新增課程',form([n.wrap,desc.wrap,pub.wrap,...(owner?[owner.wrap]:[])],c?'儲存設定':'建立課程',async()=>{
      const payload={id:c?.id,title:n.el.value,description:desc.el.value,status:pub.el.value};
      if(owner)payload.teacher_id=owner.el.value||user.id;
      const v=await call('course',payload);
      courseId=v.id;mode='教材';await next('課程已儲存。');
    }));
    if(c){
      const confirmation=input('輸入完整課程名稱確認刪除');
      const remove=form([confirmation.wrap],'永久刪除課程',async()=>{
        if(confirmation.el.value!==c.title)throw Error('輸入的名稱與目前課程名稱不符。');
        if(!window.confirm('確定永久刪除「'+c.title+'」？'))return;
        await call('delete-course',{course_id:courseId,confirmation:confirmation.el.value});
        courseId='';mode='教材';await next('課程已刪除。');
      });
      edit.append(toggle('刪除課程',box(note('將永久移除課程的影片、字幕、提問、進度、修課名單和短片。若只是暫停學生存取，可改用封存。'),remove)));
    }
    return edit;
  }
  function files(label,accept){const x=input(label,'file','',false);x.el.accept=accept;return x;}
  async function readCaptions(file){if(!file)return '';if(file.size>2000000)throw new Error('字幕檔上限為 2 MB');return file.text();}
  async function lessons(){
    const workbench=h('div',undefined,'ce-rows');
    body.append(workbench);
    const options=detail.mountable||[];
    if(options.length){
      const choice=select('其他可管理課程的影片',options.map(v=>[v.id,v.course_title+' · '+v.title]));
      body.append(card('掛載既有影片',note('掛載後共用原影片與索引。來源課程和本課程的修課權限各自生效。'),
        form([choice.wrap],'掛載到這門課',async()=>{
          await call('mount-video',{course_id:courseId,video_id:choice.el.value});
          await next('影片已掛載。');
        })));
    }else body.append(card('掛載既有影片',note('其他可管理課程目前沒有尚未掛載的已就緒影片。')));
    const rows=detail.videos.map(video=>{
      const detailText=video.mounted?'來源課程：'+video.source_course:
        (video.mount_count?'已有 '+video.mount_count+' 門課程掛載':'本課程影片');
      if(video.mounted)return row(h('strong',video.title),note(detailText),btn('解除掛載',async()=>{
        if(!confirm('確定從這門課解除「'+video.title+'」？原始影片會保留。'))return;
        await call('detach-video',{course_id:courseId,video_id:video.id});
        await next('已從本課程解除掛載。');
      },true));
      const confirmation=input('輸入完整影片名稱以確認');
      const remove=form([confirmation.wrap],'永久刪除影片',async()=>{
        if(confirmation.el.value!==video.title)throw Error('輸入的影片名稱不符。');
        if(!confirm('確定永久刪除「'+video.title+'」？所有掛載、字幕索引和觀看進度亦會移除。'))return;
        await call('delete-video',{course_id:courseId,video_id:video.id,confirmation:confirmation.el.value});
        await next('影片與關聯資料已刪除。');
      });
      const legacy=[];
      if(!video.batch_managed){
        const sub=files('選擇字幕檔','.srt,.vtt,text/vtt');
        legacy.push(toggle('補充既有影片的字幕',form([sub.wrap],'匯入字幕',async()=>{
          if(!sub.el.files[0])throw Error('請選擇字幕檔。');
          const result=await call('captions',{course_id:courseId,video_id:video.id,captions:await readCaptions(sub.el.files[0])});
          await next('已建立 '+result.segments+' 個可搜尋片段。');
        })));
      }
      return row(h('strong',video.title),note(detailText+' · '+video.segment_count+' 個索引片段'),
        ...legacy,toggle('刪除影片',note('此動作會影響所有掛載課程。'),remove));
    });
    body.append(card('課程影片管理',...(rows.length?rows:[note('目前沒有影片。')]),btn('清除本課程問答快取',async()=>{
      await call('clear-faq',{course_id:courseId});message('問答快取已清除。');
    },true)));
    const faq=await call('faq?course='+encodeURIComponent(courseId));
    if(workbench.isConnected){
      body.append(card('常見問題快取',note('有效答案 '+faq.count+' 則 · 重用 '+faq.hits+' 次')));
    }
    const {renderVideoWorkbench}=await import('/video-workbench.js');
    if(workbench.isConnected)await renderVideoWorkbench(workbench,courseId);
  }
  function roster(){
    const emails=input('學生 Email（可用換行或逗號分隔）','textarea');
    const csv=files('UTF-8 CSV 名單（最多 200 筆）','.csv,text/csv');
    const preview=h('div',undefined,'ce-rows');
    const stateNames={add:'加入已有帳號',create:'建立帳號並加入',skip:'略過'};
    let csvText='';
    function showReport(summary,committed){
      const stats=note((committed?'已建立 ':'預計建立 ')+summary.created+' 個新帳號、加入 '+summary.added+' 個已有帳號、略過 '+summary.skipped+' 列。');
      stats.setAttribute('role','status');
      const list=h('ol');
      for(const v of summary.rows){
        const li=h('li','第 '+v.row+' 行 · '+(v.name?v.name+' · ':'')+(v.email||'無 Email')+' · '+stateNames[v.state]+(v.reason?' · '+v.reason:''));
        list.append(li);
      }
      const breakdown=toggle('逐列結果（'+summary.rows.length+' 筆）',list);breakdown.open=true;
      if(committed){
        preview.replaceChildren(stats,breakdown);
        return;
      }
      const submit=btn('確認匯入',async()=>{
        const result=await call('roster-import',{course_id:courseId,csv:csvText});
        csvText='';csv.el.value='';showReport(result,true);
        const fresh=await call('detail?course='+encodeURIComponent(courseId));
        detail=fresh;
        const rosterList=body.querySelector('#ce-roster-list');
        rosterList.replaceChildren(...rosterNodes(fresh.students));
      });
      preview.replaceChildren(stats,breakdown,...(summary.created+summary.added?[submit]:[]));
    }
    function rosterNodes(students){
      return students.length?students.map(s=>row(h('strong',s.name),note(s.email),btn('撤銷修課',async()=>{
        if(!confirm('確定撤銷 '+s.name+' 的修課資格？既有問答與觀看進度會保留。'))return;
        await call('unenroll',{course_id:courseId,user_id:s.id});await next('已撤銷修課資格。');
      },true))):[note('目前沒有修課學生。')];
    }
    csv.el.onchange=()=>{csvText='';preview.replaceChildren();};
    const previewForm=form([csv.wrap],'預檢名單',async()=>{
      const file=csv.el.files[0];
      if(!file)throw Error('請先選擇 CSV 檔。');
      if(file.size>200000)throw Error('CSV 名單檔最大 200 KB。');
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      const report=await call('roster-preview',{course_id:courseId,csv:text});
      if(csv.el.files[0]!==file)return;
      csvText=text;showReport(report,false);
    });
    const rosterList=box(...rosterNodes(detail.students));rosterList.id='ce-roster-list';
    const historyRows=box(),history=toggle('查看已撤銷的修課紀錄',historyRows);
    const historyDate=new Intl.DateTimeFormat('zh-TW',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Taipei'});
    const time=value=>value?historyDate.format(new Date(value.replace(' ','T')+'Z')):'未記錄';
    async function readHistory(before=''){
      const res=await call('roster-history?course='+encodeURIComponent(courseId)+(before?'&before='+before:''));
      historyRows.querySelector('button[data-more]')?.remove();
      if(!res.items.length&&!before)historyRows.replaceChildren(note('目前沒有撤銷紀錄。'));
      for(const item of res.items){
        const reinstate=!item.active&&item.email?btn('恢復修課資格',async()=>{
          const result=await call('enroll',{course_id:courseId,emails:item.email});
          if(!result.matched)throw Error('此帳號目前無法加入修課。');
          await next('已恢復修課資格，舊的撤銷紀錄保留。');
        },true):null;
        historyRows.append(row(h('strong',item.name??'舊帳號'),note(item.email??''),
          note('加入 '+time(item.assigned_at)+' · 撤銷 '+time(item.revoked_at)+(item.active?' · 已重新加入':'')),...(reinstate?[reinstate]:[])));
      }
      if(res.next){
        const more=btn('載入更多撤銷紀錄',()=>readHistory(res.next),true);
        more.dataset.more='';
        historyRows.append(more);
      }
    }
    history.ontoggle=async()=>{
      if(!history.open||historyRows.childElementCount)return;
      try{await readHistory();}catch(error){message(error.message,true);}
    };
    body.append(
      card('逐筆加入',note('請輸入已註冊學生的完整 Email。'),form([emails.wrap],'加入修課名單',async()=>{
        const r=await call('enroll',{course_id:courseId,emails:emails.el.value});
        await next('成功比對 '+r.matched+' 位學生。'+(r.missing.length?'無可加入的帳號：'+r.missing.join('、'):''));
      })),
      card('CSV 名單預檢與匯入',note('欄位需要「姓名、Email、學號」。新帳號以學號為初始密碼，首次登入需修改。'),previewForm,preview),
      card('修課名單',rosterList,history)
    );
  }
  async function review(){
    const {renderShortStudio}=await import('/short-ui.js');
    if(body.isConnected)await renderShortStudio(body,{api:selection.api,course:courseId,selected:selection.shortId});
  }
  function administration(){
    const overview=h('a','系統總覽');overview.href='#dashboard';
    const accounts=h('a','管理使用者');accounts.href='#users';
    const notices=h('a','發布系統公告');notices.href='#notices';
    const reports=h('a','處理問題回報');reports.href='#feedback';
    return [card('管理功能',actions(overview,accounts,notices,reports))];
  }
  async function refresh(){
    const token=++version;
    tabs.replaceChildren();
    body.replaceChildren(note('載入中…'));
    const [courses,assignable]=await Promise.all([call('courses'),user.role==='admin'?call('teachers'):[]]);
    if(token!==version)return;
    teachers=assignable;
    if(!courses.some(c=>c.id===courseId))courseId=courses[0]?.id||'';
    renderCourseBanner(courses);
    const views=[...(courseId?['教材','修課名單',...(user.role==='teacher'?['提問回饋']:[]),'章節與地圖','教學短片','課程設定']:[]),
      ...(user.role==='admin'?['全站管理']:[])];
    tabs.replaceChildren(...views.map(v=>btn(v,()=>{mode=v;return refresh();},v!==mode)));
    body.replaceChildren();
    if(mode==='全站管理'){body.append(...administration());return;}
    if(!courseId||mode==='新增'){body.append(courseEditor());return;}
    if(mode==='教學短片'){await review();return;}
    if(mode==='提問回饋'||mode==='章節與地圖'){
      const slot=h('section',undefined,'ce-card ce-rows');
      body.append(slot);
      if(mode==='提問回饋'){
        const {mountTeacherFeedback}=await import('/feedback-ui.js');
        if(slot.isConnected)await mountTeacherFeedback(slot,{api:selection.api,course:courseId});
      }else{
        const {mountMapEditor}=await import('/learning-map-ui.js');
        if(slot.isConnected)await mountMapEditor(slot,{api:selection.api,course:courseId});
      }
      return;
    }
    const d=await call('detail?course='+encodeURIComponent(courseId));if(token!==version)return;detail=d;
    if(mode==='修課名單')roster();else if(mode==='課程設定')body.append(courseEditor(detail.course));else await lessons();
  }
  try{await refresh();}catch(e){message(e.message,true);}
};
})();

