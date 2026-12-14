import {node,button,link,group,title,panel,date,statusBox,showStatus,controls,choice} from '/engagement-ui.js';

const categoryNames={account:'登入／帳號',course:'課程或影片',qa:'AI 問答',line:'LINE 助教',short:'教學短片',interface:'畫面操作',other:'其他'};
const impactNames={low:'輕微',medium:'中等',high:'嚴重',blocking:'無法繼續使用'};
const statusNames={open:'待處理',processing:'處理中',resolved:'已解決',closed:'已關閉'};
const options=labels=>Object.entries(labels);
const allOptions=labels=>[['','全部'],...options(labels)];

function thumbnails(item){
  const links=node('div',null,'report-screens');
  for(const [index,img] of item.images.entries()){
    const url='/api/reports/image/'+encodeURIComponent(img.id);
    const preview=link('',url);
    preview.target='_blank';preview.rel='noopener noreferrer';
    preview.setAttribute('aria-label','在新分頁查看截圖 '+(index+1));
    const picture=node('img');
    picture.src=url;picture.alt='截圖 '+(index+1);picture.loading='lazy';
    preview.append(picture);
    links.append(preview);
  }
  return links;
}

function reportForm(status,reload){
  const category=choice('回報類別',options(categoryNames),'other'),impact=choice('影響程度',options(impactNames),'medium');
  const description=controls('問題描述','textarea');description.input.required=true;description.input.rows=5;description.input.maxLength=2000;
  const screenshots=controls('截圖（最多 3 張，每張 10 MiB）','file');
  screenshots.input.accept='image/jpeg,image/png,image/webp';screenshots.input.multiple=true;
  const filenames=node('p',null,'hint');
  const filesValid=()=>{
    const supported=['image/jpeg','image/png','image/webp'];
    const list=Array.from(screenshots.input.files);
    return list.length<=3&&list.every(file=>file.size>0&&file.size<=10*1024*1024&&(!file.type||supported.includes(file.type)));
  };
  screenshots.input.onchange=()=>{
    filenames.textContent=Array.from(screenshots.input.files).map(file=>file.name).join('、');
    screenshots.input.setCustomValidity(filesValid()?'':'最多 3 張有效的 JPEG、PNG 或 WebP 截圖，每張不得超過 10 MiB。');
  };
  const f=node('form',null,'eng-edit-form');
  const send=button('送出回報',null,true);send.type='submit';
  f.append(category.label,impact.label,description.label,screenshots.label,filenames,send,status);
  let requestID=crypto.randomUUID();
  f.onsubmit=async event=>{
    event.preventDefault();
    if(!filesValid()){showStatus(status,'請檢查截圖格式、張數或大小。',true);return;}
    send.disabled=true;
    const form=new FormData();
    form.set('id',requestID);form.set('category',category.input.value);form.set('impact',impact.input.value);
    form.set('description',description.input.value);
    for(const file of screenshots.input.files)form.append('image',file);
    try{
      const response=await fetch('/api/reports',{method:'POST',body:form});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw Error(result.error||'暫時無法送出回報。');
      requestID=crypto.randomUUID();f.reset();filenames.textContent='';
      showStatus(status,'已送出回報。可在「我的回報」查詢處理進度。');
      await reload();
    }catch(error){showStatus(status,error.message,true);}
    finally{send.disabled=false;}
  };
  return f;
}

export async function renderReports(root,{api,user}){
  const heading=title(user?.role==='admin'?'問題回報處理':'問題回報');
  if(!user){root.replaceChildren(heading,panel('登入後回報',link('登入','#login','btn')));return;}
  if(user.demo){root.replaceChildren(heading,panel('問題回報',node('p','請用正式帳號提交或處理回報。')));return;}
  const admin=user.role==='admin';
  const feedback=statusBox(),list=node('div',null,'report-list'),more=button('載入更多回報');
  more.hidden=true;
  const area=panel(admin?'回報清單':'我的回報',list,more,feedback);
  root.replaceChildren(heading);
  let filters={},cursor=null,revision=0;
  if(admin){
    const category=choice('類別',allOptions(categoryNames),''),impact=choice('影響程度',allOptions(impactNames),'');
    const state=choice('處理狀態',allOptions(statusNames),'');
    const f=node('form',null,'report-filters'),apply=button('套用篩選',null,true);apply.type='submit';
    f.append(category.label,impact.label,state.label,apply);
    f.onsubmit=async event=>{
      event.preventDefault();apply.disabled=true;
      filters={category:category.input.value,impact:impact.input.value,status:state.input.value};
      try{await load(true);}catch(error){showStatus(feedback,error.message,true);}
      finally{apply.disabled=false;}
    };
    area.insertBefore(f,list);
  }else root.append(panel('提交回報',reportForm(statusBox(),()=>load(true))));
  root.append(area);
  function card(item){
    const article=node('article',null,'report-card');
    const flag=node('strong',statusNames[item.status]||item.status,'studio-tag');
    const subject=node('h3',categoryNames[item.category]??item.category);
    const info=node('p',[item.sender,impactNames[item.impact],date(item.created_at)].filter(Boolean).join(' · '),'hint');
    article.append(group(subject,flag),info,node('p',item.description,'plain'));
    if(item.images?.length)article.append(thumbnails(item));
    if(!admin&&item.updated_at)article.append(node('p','最近更新 · '+date(item.updated_at),'hint'));
    if(admin){
      const details=node('details');
      details.append(node('summary','更新處理狀態'));
      const stateField=choice('處理狀態',options(statusNames),item.status),note=controls('管理員備註','textarea',item.admin_note);
      note.input.maxLength=2000;
      const form=node('form',null,'eng-edit-form'),save=button('儲存處理結果',null,true),message=statusBox();
      save.type='submit';form.append(stateField.label,note.label,save,message);
      const history=node('details'),entries=node('div');
      history.append(node('summary','處理紀錄'),entries);
      async function loadHistory(){
        const result=await api('/api/reports/history/'+encodeURIComponent(item.id));
        entries.replaceChildren(...(result.items.length?result.items.map(row=>node('p',
          date(row.created_at)+' · '+statusNames[row.status]+' · '+(row.name??'管理員')+(row.note?'\n'+row.note:''),'plain')):
          [node('p','目前沒有處理紀錄。','hint')]));
      }
      history.ontoggle=async()=>{
        if(!history.open)return;
        try{await loadHistory();}catch(error){entries.replaceChildren(node('p',error.message,'error'));}
      };
      form.onsubmit=async event=>{
        event.preventDefault();save.disabled=true;
        try{
          const result=await api('/api/reports/update',{id:item.id,revision:item.revision,status:stateField.input.value,note:note.input.value});
          item.status=stateField.input.value;item.revision=result.revision;
          flag.textContent=statusNames[item.status];showStatus(message,'處理結果已儲存。');
          if(history.open)await loadHistory();
        }catch(error){showStatus(message,error.message,true);}
        finally{save.disabled=false;}
      };
      details.append(form);article.append(details,history);
    }
    return article;
  }
  async function load(reset){
    const current=++revision;
    const params=new URLSearchParams({...filters,...(!reset&&cursor?{before:cursor}:{})});
    const result=await api('/api/reports?'+params);
    if(current!==revision||!root.isConnected)return;
    if(reset)list.replaceChildren();
    list.append(...result.items.map(card));
    if(!list.childElementCount)list.append(node('p','目前沒有回報。','hint'));
    cursor=result.next;more.hidden=!cursor;
  }
  more.onclick=async()=>{
    more.disabled=true;
    try{await load(false);}catch(error){showStatus(feedback,error.message,true);}
    finally{more.disabled=false;}
  };
  await load(true);
}
