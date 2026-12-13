const make=(tag,text,className)=>{
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(className)node.className=className;
  return node;
};
const button=(label,action,className='smallbutton')=>{
  const node=make('button',label,className);
  node.type='button';
  node.onclick=action;
  return node;
};
const time=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
export const quizLabel=status=>status==='passed'?'測驗已通過':status==='failed'?'測驗未通過':'測驗未作答';

export function mountQuiz(root,{course,api,onSource,onQuestion,onStatus}){
  const dialog=make('dialog',null,'quiz-modal');
  const heading=make('h2','影片小測驗');
  heading.id='quizModalTitle';
  dialog.setAttribute('aria-labelledby',heading.id);
  const caption=make('p',null,'hint');
  const notice=make('p',null,'hint');
  notice.setAttribute('role','status');
  const body=make('div');
  dialog.append(make('header'),caption,notice,body);
  dialog.firstChild.append(heading,button('關閉',()=>dialog.close()));
  root.append(dialog);
  const offered=new Set();
  let video=null,view=0,poll;
  dialog.addEventListener('close',()=>{if(!dialog.open){clearTimeout(poll);view++;}});

  function message(text,error=false){
    notice.textContent=text;
    notice.hidden=!text;
    notice.className=error?'error':'hint';
  }
  function askFirst(){
    dialog.close();
    onQuestion();
  }
  const askButton=()=>button('還有問題，想先提問',askFirst,'btn secondary');
  const active=index=>index===view&&dialog.open&&root.isConnected;
  async function load(index,mode){
    const result=await api('/api/quiz?'+new URLSearchParams({course_id:course,video_id:video.id}));
    if(active(index))render(result,index,mode);
  }
  function render(state,index,mode){
    const {attempt,result,status,available}=state;
    onStatus(video.id,status);
    message('');
    body.replaceChildren();
    if(attempt?.state==='generating'){
      message('正在依影片內容出題…');
      poll=setTimeout(()=>void load(index,mode).catch(error=>message(error.message,true)),1800);
      return;
    }
    if(mode!=='prompt'&&attempt?.state==='ready'){renderForm(attempt,index);return;}
    if((status==='passed'||mode==='result')&&result){renderResult(result,index);return;}
    if(!available&&!attempt){
      message('影片測驗的 AI 出題目前無法使用。',true);
      body.append(askButton());
      return;
    }
    const actions=make('div',null,'quiz-actions');
    actions.append(button(attempt?.state==='ready'?'繼續測驗':'立刻開始測驗',()=>{
      if(attempt?.state==='ready'){body.replaceChildren();renderForm(attempt,index);return;}
      void action({action:'start'},index,'正在依影片內容出題…','form');
    },'btn'),askButton());
    body.append(actions);
    if(result)body.append(button('查看上次作答',()=>{body.replaceChildren();renderResult(result,index);}));
    actions.querySelector('button')?.focus();
  }
  async function action(data,index,loading,next){
    if(!active(index))return;
    const selected=video.id;
    message(loading);
    body.querySelectorAll('button,input').forEach(node=>{node.disabled=true;});
    try{
      const result=await api('/api/quiz',{...data,course_id:course,video_id:selected});
      if(result.state==='graded')onStatus(selected,result.passed?'passed':'failed');
      if(active(index))await load(index,result.state==='graded'?'result':next);
    }catch(error){
      if(active(index))message(error.message,true);
    }finally{
      if(active(index))body.querySelectorAll('button,input').forEach(node=>{node.disabled=false;});
    }
  }
  function renderForm(attempt,index){
    const form=make('form',null,'quiz-form');
    form.append(make('p','答對至少三分之二即通過。','hint'));
    attempt.items.forEach((item,i)=>{
      const field=make('fieldset',null,'quiz-item');
      const legend=make('legend',(i+1)+'. '+item.question);
      legend.tabIndex=-1;
      field.append(legend);
      item.options.forEach((option,j)=>{
        const label=make('label',null,'quiz-option');
        const input=make('input');
        input.name='q'+i;
        input.type='radio';
        input.required=true;
        input.value=String(j);
        label.append(input,make('span',option));
        field.append(label);
      });
      form.append(field);
    });
    const submit=make('button','交卷','btn');
    submit.type='submit';
    form.append(submit,askButton());
    form.onsubmit=event=>{
      event.preventDefault();
      const answers=new FormData(form);
      void action({action:'submit',id:attempt.id,answers:attempt.items.map((_,i)=>Number(answers.get('q'+i)))},index,'正在計分…','result');
    };
    body.append(form);
    form.querySelector('legend')?.focus();
  }
  function renderResult(attempt,index){
    const result=make('h3',quizLabel(attempt.passed?'passed':'failed')+' · '+attempt.score+'／'+attempt.items.length+' 題答對');
    result.tabIndex=-1;
    body.append(result);
    attempt.items.forEach((item,i)=>{
      const row=make('div',null,'quiz-result-item');
      row.append(make('strong',(i+1)+'. '+item.question),
        make('p',attempt.answers[i]===item.correct?'答對了。':'你的答案是「'+item.options[attempt.answers[i]]+'」。'),
        make('p','正確答案是「'+item.options[item.correct]+'」。'),
        make('blockquote',item.source.quote),
        button('複習 '+time(item.source.start),()=>{
          dialog.close();
          onSource(item.source);
        }));
      body.append(row);
    });
    if(!attempt.passed)body.append(button('重新測驗',()=>void action({action:'start'},index,'正在重新出題…','form'),'btn'));
    result.focus();
  }
  return (selected,status,automatic=false)=>{
    if(!root.isConnected||dialog.open)return;
    if(automatic&&(status==='passed'||offered.has(selected.id)))return;
    offered.add(selected.id);
    video=selected;
    caption.textContent=selected.title;
    body.replaceChildren();
    message('正在載入測驗…');
    const index=++view;
    dialog.showModal();
    void load(index,automatic?'prompt':'form').catch(error=>{if(active(index))message(error.message,true);});
  };
}
