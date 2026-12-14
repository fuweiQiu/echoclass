const dateFormat=new Intl.DateTimeFormat('zh-TW',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Taipei'});
const amount=new Intl.NumberFormat('zh-TW');
const roleNames={student:'學生',teacher:'教師',admin:'管理員'};
const activityNames={login:'登入',video_open:'開啟影片',question:'提出問題',short_view:'查看短影音'};
const videoStates={uploading:'上傳中',queued:'待處理',processing:'處理中',completed:'完成',failed:'失敗',no_index:'尚無索引'};
const node=(tag,text,className)=>{
  const element=document.createElement(tag);
  if(text!=null)element.textContent=text;
  if(className)element.className=className;
  return element;
};
function button(text,action,primary=false){
  const el=node('button',text,'btn'+(primary?'':' secondary'));
  el.type='button';
  if(action)el.onclick=action;
  return el;
}
function link(text,href,className){
  const a=node('a',text,className);
  a.href=href;
  return a;
}
function group(...children){
  const div=node('div',null,'eng-actions');
  div.append(...children);
  return div;
}
function title(text,description){
  const heading=node('header',null,'heading');
  heading.append(node('h1',text));
  if(description)heading.append(node('p',description));
  return heading;
}
function panel(heading,...children){
  const section=node('section',null,'panel eng-panel');
  section.append(node('h2',heading),...children);
  return section;
}
function date(value){
  const when=new Date(String(value??'').replace(' ','T')+'Z');
  return isNaN(when)?'日期未記錄':dateFormat.format(when);
}
function statusBox(){
  const status=node('p',null,'eng-status');
  status.setAttribute('role','status');
  return status;
}
function showStatus(status,text,error=false){
  status.className='eng-status '+(error?'error':'');
  status.textContent=text;
}
function controls(text,type,value){
  const label=node('label',text,'eng-field');
  const input=node(type==='textarea'?'textarea':'input',null,type==='checkbox'?'':'field');
  if(type!=='textarea')input.type=type;
  if(value!=null)input.value=value;
  label.append(input);
  return {label,input};
}
function choice(label,values,value){
  const wrap=node('label',label,'eng-field'),select=node('select',null,'field');
  for(const [id,name] of values){
    const option=node('option',name);
    option.value=id;
    select.append(option);
  }
  select.value=value;
  wrap.append(select);
  return {label:wrap,input:select};
}
function courseHref(id){return '#course/'+encodeURIComponent(id);}
function manageHref(id,detail=''){return '#manage/'+encodeURIComponent(id)+(detail?'/'+encodeURIComponent(detail):'');}
function percent(part,total){return total?Math.round(100*part/total):0;}
function pair(first,second){
  const grid=node('div',null,'eng-columns');
  grid.append(first,second);
  return grid;
}
function stats(items){
  const div=node('dl',null,'eng-metrics');
  for(const [label,value,detail] of items){
    const card=node('div');
    card.append(node('dt',label),node('dd',typeof value==='number'?amount.format(value):value));
    if(detail)card.append(node('dd',detail,'hint'));
    div.append(card);
  }
  return div;
}
function list(items,map,empty){
  if(!items.length)return node('p',empty,'hint');
  const ul=node('ul',null,'eng-list');
  for(const item of items){
    const li=node('li');
    li.append(...map(item));
    ul.append(li);
  }
  return ul;
}

function studentDash(data){
  const {stats:s,courses,recent,resume}=data;
  const avg=courses.length?Math.round(courses.reduce((sum,c)=>sum+percent(c.completed,c.videos),0)/courses.length):0;
  const buttons=[link('我的課程','#home','btn secondary'),link('前往 LINE 提問','#line','btn secondary')];
  if(resume){
    const params=new URLSearchParams({course:resume.course_id,video:resume.video_id,t:String(Math.floor(resume.position))});
    buttons.unshift(link('繼續觀看 '+resume.title,'/?'+params,'btn'));
  }
  return [
    title('學習總覽',data.demo?'展示學生帳號目前顯示四門公開課。':'查看觀看進度、影片測驗和提問紀錄。'),
    stats([['本週提問',s.week],['平均課程完成度',avg+'%'],['累計提問',s.questions],
      ['回答命中率',s.questions?percent(s.answered,s.questions)+'%':'—','有教材引用的回答比例']]),
    group(...buttons),
    pair(panel('課程進度',list(courses,c=>{
      const progress=node('progress');
      progress.value=c.completed;progress.max=c.videos||1;
      progress.setAttribute('aria-label',c.title+' 完成進度');
      const passed=c.quizzes_passed??0,failed=c.quizzes_failed??0;
      const quiz=data.demo?[]:[node('span','測驗通過 '+passed+' · 未通過 '+failed+' · 未作答 '+Math.max(0,c.videos-passed-failed),'hint')];
      return [link(c.title,courseHref(c.id)),node('span',c.completed+' / '+c.videos+' 部','hint'),progress,...quiz];
    },'目前沒有已發布的修課課程。')),
    panel('最近提問',list(recent,q=>[link(q.question,courseHref(q.course_id)),
      node('span',q.course_title+' · '+date(q.created_at),'hint')],'目前沒有提問紀錄。')))
  ];
}

function teacherDash(data){
  const {stats:s,uploads,references}=data;
  return [
    title('教師總覽',data.demo?'查看示範教材及教師總覽。':'查看授課教材、處理狀態與學生常引用的影片。'),
    stats([['授課課程',s.courses],['課程影片',s.videos],['可檢索片段',s.segments],['學生累計提問',s.questions]]),
    data.demo?group(link('查看教學管理展示','#manage','btn')):
      group(link('上傳教材','#manage','btn'),link('管理課程','#manage','btn secondary')),
    pair(panel(data.demo?'示範教材':'最近上傳',list(uploads,u=>[link(u.title,data.demo?courseHref(u.course_id):manageHref(u.course_id)),
      node('span',u.course_title+' · '+(videoStates[u.status]??u.status),'hint')],'目前沒有上傳紀錄。')),
    panel('最常被引用的影片',list(references,v=>[link(v.title,manageHref(v.course_id)),
      node('span',amount.format(v.citations)+' 次引用','hint')],'目前沒有教材引用紀錄。')))
  ];
}

function administratorDash(data,api){
  const {stats:s,users,usage,events,services,lineLinked}=data;
  const total=users.reduce((sum,u)=>sum+u.total,0),activeStudents=users.find(row=>row.role==='student')?.active??0;
  const buckets=Object.fromEntries(usage.map(u=>[u.kind,u.total]));
  const servicesPanel=panel('系統服務',list(services,v=>[node('strong',v.name),node('span',v.status,'hint')],'正式管理員可查看服務狀態。'));
  if(!data.demo){
    const status=statusBox(),refresh=button('重新檢查服務'),issues=node('div');
    const counts=services.find(item=>item.name==='語音轉文字')?.status??'';
    servicesPanel.replaceChildren(node('h2','系統服務'),group(refresh),status,issues,node('p',counts,'hint'));
    async function probe(){
      refresh.disabled=true;showStatus(status,'正在檢查服務…');
      try{
        const data=await api('/api/dashboard/health');
        if(!servicesPanel.isConnected)return;
        issues.replaceChildren(list(data.services,v=>[node('strong',v.name),
          node('span',v.status+(v.heartbeat?' · 心跳 '+dateFormat.format(new Date(v.heartbeat)):''),v.state==='error'?'error':'hint')],'目前沒有服務狀態。'));
        showStatus(status,'檢查時間 · '+dateFormat.format(new Date(data.checkedAt)));
      }catch(error){showStatus(status,error.message,true);}
      finally{refresh.disabled=false;}
    }
    refresh.onclick=probe;
    queueMicrotask(()=>{if(servicesPanel.isConnected)void probe();});
  }
  return [
    title('系統總覽',data.demo?'展示資料 · 管理權限及個人資料需要正式管理員帳號。':'掌握使用情形、服務設定與帳號狀態。'),
    stats([['使用者',data.demo?'—':total],['課程影片',s.videos],['可檢索片段',s.segments],['累計提問',s.questions]]),
    ...(!data.demo?[group(link('管理使用者','#users','btn'),link('管理課程與教材','#manage','btn secondary'),
      link('發布系統公告','#notices','btn secondary'))]:[]),
    pair(panel('使用者分布',list(Object.entries(roleNames),([key,label])=>{
      const count=users.find(u=>u.role===key);
      return [node('strong',label),node('span',data.demo?'展示模式':(count?.total??0)+' 人 · '+(count?.active??0)+' 人啟用','hint')];
    },''),node('p',data.demo?'LINE 綁定率 · —':'LINE 綁定率 · '+percent(lineLinked,activeStudents)+'%（'+lineLinked+' / '+activeStudents+'）','hint')),
    servicesPanel),
    panel('本月使用統計',stats(Object.entries(activityNames).map(([id,label])=>[label,data.demo?'—':buckets[id]??0]))),
    panel('最近使用事件',list(events,v=>[node('strong',activityNames[v.kind]??v.kind),
      node('span',[v.user_name||'使用者',v.course_title,date(v.created_at)].filter(Boolean).join(' · '),'hint')],'目前沒有事件。'))
  ];
}

export async function renderDashboard(root,api){
  const data=await api('/api/dashboard');
  if(!root.isConnected)return;
  const sections=data.role==='student'?studentDash(data):data.role==='teacher'?teacherDash(data):administratorDash(data,api);
  root.replaceChildren(...sections);
}

export async function renderUsers(root,api,currentUser){
  const search=controls('搜尋姓名或 Email','search'),form=node('form',null,'eng-form');
  search.input.maxLength=100;
  const submit=button('搜尋',null,true);submit.type='submit';
  form.append(search.label,submit);
  const content=node('div',null,'eng-user-list'),status=statusBox();
  const more=button('載入更多使用者');
  more.hidden=true;
  root.replaceChildren(title('使用者管理'),link('返回系統總覽','#dashboard','backlink'),panel('帳號',form,status,content,more));
  let page=null,query='',generation=0;
  async function load(append=false){
    const revision=++generation;
    const params=new URLSearchParams({q:query,...(append&&page?{before:page}:{})});
    const result=await api('/api/dashboard/users?'+params);
    if(revision!==generation||!root.isConnected)return;
    if(!append)content.replaceChildren();
    result.items.forEach(user=>content.append(userEditor(user,result.defaultDaily)));
    page=result.next;
    more.hidden=!page;
    if(!content.childElementCount)content.append(node('p','找不到符合條件的使用者。','hint'));
  }
  function userEditor(user,defaultDaily){
    const field=controls('姓名','text',user.name),role=choice('角色',Object.entries(roleNames),user.role);
    field.input.required=true;field.input.maxLength=80;
    const enabled=controls('啟用帳號','checkbox');enabled.input.checked=!user.disabled;
    const limit=choice('每日提問上限',[['default','全站預設（'+defaultDaily+' 次）'],['unlimited','不限次數'],['custom','自訂次數']],
      user.daily_question_limit===null?'default':user.daily_question_limit===0?'unlimited':'custom');
    const custom=controls('每日提問次數','number',user.daily_question_limit||defaultDaily);
    custom.input.min=1;custom.input.max=10000;custom.input.step=1;
    const self=user.id===currentUser.id;
    role.input.disabled=self;enabled.input.disabled=self;
    const toggle=()=>{
      limit.label.hidden=role.input.value!=='student';
      custom.label.hidden=limit.label.hidden||limit.input.value!=='custom';
      custom.input.disabled=custom.label.hidden;
    };
    role.input.onchange=toggle;limit.input.onchange=toggle;toggle();
    const edit=node('details',null,'eng-user'),summary=node('summary');
    summary.append(node('strong',user.name),node('span',user.email+' · '+roleNames[user.role]+' · '+(user.disabled?'已停用':'已啟用'),'hint'));
    const f=node('form',null,'eng-edit-form'),save=button('儲存帳號',null,true),message=statusBox();
    save.type='submit';
    f.append(node('p',user.enrollments+' 門修課 · '+user.questions+' 則提問 · '+date(user.created_at),'hint'),
      field.label,role.label,enabled.label,limit.label,custom.label,save,message);
    f.onsubmit=async event=>{
      event.preventDefault();
      if((user.role!==role.input.value||Boolean(user.disabled)===enabled.input.checked)&&!confirm('確定更新「'+user.name+'」的帳號權限？'))return;
      save.disabled=true;
      try{
        await api('/api/dashboard/users',{id:user.id,name:field.input.value,role:role.input.value,disabled:!enabled.input.checked,
          daily_question_limit:role.input.value!=='student'||limit.input.value==='default'?null:
            limit.input.value==='unlimited'?0:Number(custom.input.value)});
        await load();
        showStatus(status,'已儲存帳號。');
      }catch(error){showStatus(message,error.message,true);}
      finally{save.disabled=false;}
    };
    edit.append(summary,f);
    return edit;
  }
  form.onsubmit=async event=>{
    event.preventDefault();query=search.input.value.trim();
    try{showStatus(status,'');await load();}catch(error){showStatus(status,error.message,true);}
  };
  more.onclick=async()=>{
    more.disabled=true;
    try{await load(true);}catch(error){showStatus(status,error.message,true);}
    finally{more.disabled=false;}
  };
  await load();
}

function noticeLink(item){
  if(item.audience==='individual')return manageHref(item.course_id,item.target_id);
  if(item.course_id)return courseHref(item.course_id);
  return '';
}
export async function renderNotices(root,{api,user,updateUnread}){
  const items=node('div',null,'eng-notice-list'),status=statusBox();
  const readAll=button('全部標為已讀'),more=button('載入更多通知');
  const holder=panel('通知收件匣',group(readAll),status,items,more);
  readAll.disabled=true;more.hidden=true;
  root.replaceChildren(title('站內通知'),holder);
  if(user.role==='admin'&&!user.demo){
    const headline=controls('公告標題','text'),body=controls('公告內容','textarea'),urgent=controls('緊急公告','checkbox');
    headline.input.required=true;headline.input.maxLength=100;
    body.input.required=true;body.input.maxLength=2000;body.input.rows=4;
    const f=node('form',null,'eng-edit-form'),send=button('發送給啟用中的學生',null,true),sent=statusBox();
    send.type='submit';f.append(headline.label,body.label,urgent.label,send,sent);
    f.onsubmit=async event=>{
      event.preventDefault();send.disabled=true;
      try{
        const result=await api('/api/notices',{action:'publish',title:headline.input.value,body:body.input.value,urgent:urgent.input.checked});
        f.reset();showStatus(sent,'公告已送達 '+result.recipients+' 位學生。');
      }catch(error){showStatus(sent,error.message,true);}
      finally{send.disabled=false;}
    };
    root.append(panel('發送系統公告',f));
  }
  let cursor=null;
  const displayed=new Map();
  function update(count){updateUnread(count);readAll.disabled=count===0;}
  function markRead(article){
    article.classList.remove('is-unread');
    article.querySelector('.eng-read-label').textContent='已讀';
    article.querySelector('.eng-mark-read').disabled=true;
  }
  function renderItem(item){
    const article=node('article',null,'eng-notice'+(item.read_at?'':' is-unread'));
    const headline=node('h3',item.title),state=node('span',item.read_at?'已讀':'未讀','eng-read-label');
    const flags=group(state,node('time',date(item.created_at),'hint'));
    if(item.urgent)flags.prepend(node('strong','緊急','eng-urgent'));
    const actions=group();
    async function read(){
      if(!item.read_at){
        const result=await api('/api/notices',{action:'read',id:item.id});
        item.read_at=true;markRead(article);update(result.unread);
      }
    }
    const mark=button('標為已讀',async()=>{
      mark.disabled=true;
      try{await read();}catch(error){mark.disabled=false;showStatus(status,error.message,true);}
    });
    mark.classList.add('eng-mark-read');mark.disabled=Boolean(item.read_at);
    actions.append(mark);
    const href=noticeLink(item);
    if(href){
      const open=link(item.audience==='individual'?'開啟腳本':'開啟課程',href,'btn secondary');
      open.onclick=async event=>{
        if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
        event.preventDefault();
        try{await read();location.hash=href;}catch(error){showStatus(status,error.message,true);}
      };
      actions.append(open);
    }
    article.append(flags,headline,node('p',item.body,'plain'),actions);
    displayed.set(item.id,{item,article});
    return article;
  }
  async function load(){
    const data=await api('/api/notices'+(cursor?'?before='+cursor:''));
    if(!root.isConnected)return;
    if(!displayed.size&&!data.items.length)items.replaceChildren(node('p','目前沒有通知。','hint'));
    else items.append(...data.items.filter(item=>!displayed.has(item.id)).map(renderItem));
    cursor=data.next;more.hidden=!cursor;update(data.unread);
  }
  readAll.onclick=async()=>{
    readAll.disabled=true;
    try{
      const data=await api('/api/notices',{action:'read-all'});
      for(const {article,item} of displayed.values()){item.read_at=true;markRead(article);}
      update(data.unread);
    }catch(error){readAll.disabled=false;showStatus(status,error.message,true);}
  };
  more.onclick=async()=>{
    more.disabled=true;
    try{await load();}catch(error){showStatus(status,error.message,true);}
    finally{more.disabled=false;}
  };
  await load();
}

function launchLink(text,url){
  const a=link(text,url,'btn secondary');
  a.target='_blank';a.rel='noreferrer noopener';
  return a;
}
export async function renderLine(root,{api,user,course}){
  const help='取得一次性綁定碼，將訊息傳給 LINE 官方帳號，即可從聊天室提問。';
  const pageTitle=title('LINE 課程助教',course?.title??help);
  if(!user){root.replaceChildren(pageTitle,panel('登入後開始',link('登入以綁定','#login','btn')));return;}
  if(user.role!=='student'||user.demo){
    root.replaceChildren(pageTitle,panel('LINE 綁定',node('p','請用正式學生帳號登入後綁定。')));
    return;
  }
  const binding=await api('/api/line-bind');
  if(!root.isConnected)return;
  const status=statusBox(),result=node('div',null,'eng-line-result');
  const note=node('p',binding.linked?'已綁定 LINE'+(binding.courseTitle?' · 目前課程：'+binding.courseTitle:''):'尚未綁定 LINE。');
  const buttons=group();
  root.replaceChildren(pageTitle,panel('連結 LINE 帳號',note,buttons,status,result));
  if(!binding.enabled)result.append(node('p','正式站尚未啟用 LINE 官方帳號。你仍可在課程頁提問。','notice'));
  if(binding.linked)buttons.append(button('解除綁定',async event=>{
    const trigger=event.currentTarget;
    if(!confirm('確定解除這個帳號的 LINE 綁定？'))return;
    trigger.disabled=true;
    try{
      const response=await fetch('/api/line-bind',{method:'DELETE',credentials:'same-origin'});
      if(!response.ok)throw Error('目前無法解除綁定，請稍後重試。');
      await renderLine(root,{api,user,course});
    }catch(error){showStatus(status,error.message,true);}
    finally{trigger.disabled=false;}
  }));
  if(binding.enabled)buttons.prepend(button(course?'產生課程 QR Code':'取得綁定碼',async event=>{
    const trigger=event.currentTarget;trigger.disabled=true;
    try{
      const data=await api('/api/line-bind',course?{course_id:course.id}:{});
      if(!root.isConnected)return;
      showStatus(status,'綁定碼已產生，10 分鐘內有效，只能使用一次。');
      const code=node('code',data.code,'eng-code'),links=group();
      result.replaceChildren(node('p',course?'用手機掃碼並送出預填訊息。也可手動貼上綁定碼。':help),code,links);
      if(navigator.clipboard)links.append(button('複製綁定碼',async()=>{try{
        await navigator.clipboard.writeText(data.code);showStatus(status,'已複製綁定碼。');
      }catch(error){showStatus(status,'可選取上方綁定碼手動複製。',true);}}));
      if(data.launchUrl)links.append(launchLink('用 LINE 開啟綁定訊息',data.launchUrl));
      if(data.botUrl)links.append(launchLink('加入 LINE 官方帳號',data.botUrl));
      if(course&&data.launchUrl){
        try{
          const {toCanvas}=await import('/line-qr.js');
          const canvas=node('canvas',null,'eng-qr');
          canvas.setAttribute('role','img');canvas.setAttribute('aria-label','LINE 課程綁定 QR Code');
          await toCanvas(canvas,data.launchUrl,{width:224,margin:3});
          result.prepend(canvas);
        }catch{showStatus(status,'QR Code 暫時無法顯示，可以用按鈕開啟 LINE 或手動傳送綁定碼。',true);}
      }
    }catch(error){showStatus(status,error.message,true);}
    finally{trigger.disabled=false;}
  },true));
}

export {node,button,link,group,title,panel,date,statusBox,showStatus,controls,choice};
