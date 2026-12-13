const element=(tag,text,className)=>{
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(className)node.className=className;
  return node;
};

export async function mountQuiz(root,{course,api,onSource}){
  if(!root.isConnected)return;
  const status=element('p',null,'hint');
  status.setAttribute('role','status');
  const content=element('div');
  root.replaceChildren(status,content);
  const path='/api/quiz';
  let state,busy=false,poll;
  function notice(text,error=false){
    status.textContent=text;
    status.className=error?'error':'hint';
  }
  function button(label,action,primary=false){
    const node=element('button',label,primary?'btn':'smallbutton');
    node.type='button';
    node.onclick=action;
    return node;
  }
  function timing(seconds){
    return '影片 '+Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
  }
  async function load(){
    if(!root.isConnected)return;
    state=await api(path+'?'+new URLSearchParams({course_id:course}));
    if(root.isConnected){notice('');render();}
  }
  async function mutate(data,message){
    if(busy||!root.isConnected)return;
    busy=true;
    notice(message);
    content.querySelectorAll('button,input').forEach(node=>{node.disabled=true;});
    try{
      await api(path,{...data,course_id:course});
      await load();
      if(data.action==='start')content.querySelector('legend')?.focus();
    }catch(error){
      notice(error.message||'暫時無法完成測驗，請再試一次。',true);
    }finally{
      busy=false;
      content.querySelectorAll('button,input').forEach(node=>{node.disabled=false;});
    }
  }
  function renderQuestions(attempt,phase){
    const form=element('form',null,'quiz-form');
    form.append(element('h3',phase==='pre'?'前測':'後測'));
    attempt.items.forEach((item,i)=>{
      const field=element('fieldset',null,'quiz-item');
      const legend=element('legend',(i+1)+'. '+item.question);
      legend.tabIndex=-1;
      field.append(legend);
      item.options.forEach((option,j)=>{
        const label=element('label',null,'quiz-option');
        const input=element('input');
        input.name='q'+i;
        input.type='radio';
        input.required=true;
        input.value=String(j);
        label.append(input,element('span',option));
        field.append(label);
      });
      form.append(field);
    });
    const submit=element('button','交卷','btn');
    submit.type='submit';
    form.append(submit);
    if(phase==='pre')form.append(button('略過前測',()=>mutate({action:'skip'},'正在略過前測…')));
    form.onsubmit=event=>{
      event.preventDefault();
      const answers=new FormData(form);
      return mutate({action:'submit',id:attempt.id,answers:attempt.items.map((_,i)=>Number(answers.get('q'+i)))},'正在計分…');
    };
    content.append(form);
  }
  function renderResult(attempt,phase){
    if(attempt?.state!=='graded')return;
    const section=element('details',null,'quiz-result');
    section.open=phase==='後測'||!state.post;
    section.append(element('summary',phase+' '+attempt.score+'／'+attempt.items.length+' 題答對'));
    attempt.items.forEach((item,i)=>{
      const row=element('div',null,'quiz-result-item');
      row.append(element('strong',(i+1)+'. '+item.question),
        element('p',attempt.answers[i]===item.correct?'答對了。':'你的答案是「'+item.options[attempt.answers[i]]+'」。'),
        element('p','正確答案是「'+item.options[item.correct]+'」。'),
        element('blockquote',item.source.quote),
        button(timing(item.source.start)+'　'+item.source.title,()=>{
          if(!onSource(item.source))notice('這段引用的來源影片已下架。',true);
        }));
      section.append(row);
    });
    content.append(section);
  }
  function render(){
    clearTimeout(poll);
    const {pre,post,available}=state;
    content.replaceChildren();
    renderResult(pre,'前測');
    renderResult(post,'後測');
    const active=pre?.state==='ready'?pre:post?.state==='ready'?post:null;
    const generating=pre?.state==='generating'||post?.state==='generating';
    if(active){renderQuestions(active,active===pre?'pre':'post');return;}
    if(generating){
      notice('Gemini 正在依課程教材出題…');
      poll=setTimeout(()=>void load().catch(error=>notice(error.message,true)),2200);
      return;
    }
    if(!available){content.append(element('p','動態出題尚未啟用。','hint'));return;}
    const start=phase=>mutate({action:'start',phase},'正在依課程教材出題…');
    const actions=element('div',null,'quiz-actions');
    if(pre?.state==='graded'||pre?.state==='skipped'){
      if(pre.state==='skipped')content.append(element('p','已略過前測。','hint'));
      actions.append(button(post?.state==='graded'?'再做一次後測':'開始後測',()=>start('post'),true));
    }else actions.append(button('開始前測',()=>start('pre'),true),
      button('略過前測',()=>mutate({action:'skip'},'正在略過前測…')));
    content.append(actions);
  }
  try{await load();}
  catch(error){notice(error.message||'暫時無法取得測驗進度。',true);}
}
