const node=(tag,text,className)=>{
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(className)el.className=className;
  return el;
};
const button=(label,action,className='smallbutton')=>{
  const control=node('button',label,className);
  control.type='button';
  control.onclick=action;
  return control;
};
const statusNode=(tag='p')=>{
  const status=node(tag,undefined,'hint');
  status.setAttribute('role','status');
  status.hidden=true;
  return status;
};
function message(status,text,error=false){
  status.textContent=text;
  status.hidden=!text;
  status.className=error?'error':'hint';
}
const date=iso=>iso?.slice(0,10)??'';

export function createQuestionShareControls(classroom,{api,course,available}){
  const states=new Map(),inFlight=new Set(),path='/api/question-sharing';
  return (item,{inline=false}={})=>{
    const shared=()=>states.get(item.id)??Boolean(item.shared);
    if(inline&&!available&&!shared())return null;
    const row=inline?node('span',undefined,'question-share-inline'):node('div',undefined,'question-share-actions');
    row.dataset.shareFor=item.id;
    const label=node('span',undefined,'hint');
    if(inline)label.setAttribute('aria-live','polite');
    const status=statusNode(inline?'span':'p');
    const toggle=button('分享給老師',async()=>{
      if(inFlight.has(item.id))return;
      inFlight.add(item.id);
      refreshAll();
      try{
        const result=await api(path,{course_id:course,id:item.id,shared:!shared()});
        states.set(item.id,result.shared);
        message(status,inline?'':result.shared?'已分享給授課教師。':'已收回這則提問。');
      }catch(error){message(status,error.message,true);}
      finally{
        inFlight.delete(item.id);
        refreshAll();
      }
    });
    const refreshAll=()=>classroom.querySelectorAll('[data-share-for="'+CSS.escape(item.id)+'"]').forEach(control=>
      control.dispatchEvent(new Event('share-state')));
    function refresh(){
      const active=shared();
      const caption=inline
        ?active?'已分享給授課教師。':'要把這則問題分享給老師嗎？老師可以用它規劃下次上課或補充教材。'
        :active?'已分享':'私人';
      if(label.textContent!==caption)label.textContent=caption;
      toggle.textContent=active?'收回分享':'分享給老師';
      toggle.disabled=inFlight.has(item.id)||(!active&&!available);
      row.hidden=inline&&!active&&!available;
    }
    row.addEventListener('share-state',refresh);
    row.append(label,toggle,status);
    refresh();
    return row;
  };
}

export function mountStudentQuestionSharing(root,{api,course,shareControl,reason}){
  if(!root.isConnected)return;
  const panel=node('details');
  const status=statusNode(),content=node('div',undefined,'question-share-list');
  const path='/api/question-sharing';
  panel.append(node('summary','我的提問分享'),
    node('p','每則提問預設為私人。分享後，授課教師可看題目，AI 也可用它整理教學建議。','hint'),status,content);
  if(reason)root.append(node('p',reason,'hint'));
  root.append(panel);
  let items=[],next=null,busy=false;
  function render(){
    const lines=items.map(item=>{
      const row=node('div',undefined,'question-share-row');
      const details=node('div');
      details.append(node('strong',item.question),node('p',item.channel+' · '+date(item.created_at),'hint'));
      row.append(details,shareControl(item));
      return row;
    });
    content.replaceChildren(...(lines.length?lines:[node('p','目前沒有提問紀錄。','hint')]));
    if(next)content.append(button('載入更多提問',()=>void load(next)));
  }
  async function load(before){
    if(!panel.isConnected||busy)return;
    busy=true;
    message(status,'正在讀取提問…');
    try{
      const params=new URLSearchParams({course_id:course});
      if(before)params.set('before',before);
      const data=await api(path+'?'+params);
      items=before?[...items,...data.items]:data.items;
      next=data.next;
      render();
      message(status,'');
    }catch(error){message(status,error.message,true);}
    finally{busy=false;}
  }
  panel.addEventListener('toggle',()=>{if(panel.open)void load();});
}

function quote(item,course){
  const row=node('blockquote',undefined,'shared-question');
  row.append(node('p',item.question));
  const context=node('div',undefined,'quiz-actions');
  context.append(node('span',item.channel+' · '+date(item.created_at),'hint'));
  if(item.source){
    const start=item.source.start;
    const link=node('a',item.source.title+' · '+Math.floor(start/60)+':'+String(Math.floor(start%60)).padStart(2,'0'));
    link.href='/?'+new URLSearchParams({course,video:item.source.videoId,t:String(Math.floor(start))});
    context.append(link);
  }
  row.append(context);
  return row;
}

export async function mountTeacherFeedback(root,{api,course}){
  if(!root.isConnected)return;
  const header=node('h3','學生分享的提問');
  const status=statusNode(),summary=node('section',undefined,'question-share-summary');
  const content=node('section',undefined,'question-share-list');
  const path='/api/manage/question-feedback';
  const url=extra=>path+'?'+new URLSearchParams({course,...extra});
  let revision=null,items=[],next=null,busy=false,aiAvailable=false;
  const generate=button('生成 AI 教學摘要',async()=>{
    generate.disabled=true;
    message(status,'正在整理已分享的提問…');
    summary.replaceChildren();
    try{
      const result=await api(path,{course_id:course,action:'summarize'});
      if(!root.isConnected)return;
      if(result.revision!==revision){await load();return;}
      summary.append(node('h4','教學摘要'),node('p','依最近 '+result.analyzed+' 則已分享的提問整理。','hint'));
      for(const group of result.groups){
        const box=node('article',undefined,'ce-row');
        box.append(node('h4',group.topic+'（'+group.count+' 則）'),node('p',group.suggestion),
          ...group.examples.map(item=>quote(item,course)));
        summary.append(box);
      }
      message(status,result.groups.length?'':'目前沒有可產生摘要的分享。');
    }catch(error){message(status,error.message,true);}
    finally{generate.disabled=!aiAvailable||!items.length;}
  },'btn');
  root.append(header,node('p','清單只會顯示學生主動分享給你的題目。摘要會附代表提問和可核對的影片時間點。','hint'),
    generate,status,summary,content);
  generate.disabled=true;
  function render(){
    generate.disabled=!aiAvailable||!items.length;
    content.replaceChildren(...(items.length?items.map(item=>quote(item,course)):[node('p','目前還沒有學生分享提問。','hint')]));
    if(next)content.append(button('載入更多分享',()=>void load(next)));
  }
  async function load(before){
    if(busy||!root.isConnected)return;
    busy=true;
    try{
      let data=await api(url(before?{before}:{}));
      const append=Boolean(before)&&data.revision===revision;
      if(before&&!append)data=await api(url({}));
      if(!root.isConnected)return;
      if(data.revision!==revision)summary.replaceChildren();
      items=append?[...items,...data.items]:data.items;
      next=data.next;
      revision=data.revision;
      aiAvailable=data.aiAvailable;
      render();
      message(status,aiAvailable?'':'Gemini 啟用後即可產生教學摘要。');
    }catch(error){
      items=[];
      summary.replaceChildren();
      content.replaceChildren();
      generate.disabled=true;
      message(status,error.message,true);
    }finally{busy=false;}
  }
  async function check(){
    if(!root.isConnected)return;
    if(document.visibilityState==='visible'&&!busy){
      try{
        const current=await api(url({check:'1'}));
        if(current.revision!==revision)await load();
      }catch{await load();}
    }
    if(root.isConnected)setTimeout(check,12000);
  }
  await load();
  if(root.isConnected)setTimeout(check,12000);
}
