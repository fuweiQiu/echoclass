const make=(tag,text,className)=>{
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(className)node.className=className;
  return node;
};
const button=(text,action,className='smallbutton')=>{
  const control=make('button',text,className);
  control.type='button';
  control.onclick=action;
  return control;
};
const clock=value=>Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0');

export function renderLearningMap(root,map,videos,onVideo){
  root.replaceChildren();
  if(!map?.nodes.length){root.append(make('p','目前沒有學習地圖。','hint'));return;}
  const nodes=new Map(map.nodes.map(item=>[item.id,item]));
  const resources=new Map(videos.map(video=>[video.id,video]));
  const levels=new Map(),layers=[];
  function depth(item){
    if(!levels.has(item.id)){
      const before=item.prerequisites.map(id=>depth(nodes.get(id)));
      levels.set(item.id,before.length?Math.max(...before)+1:0);
    }
    return levels.get(item.id);
  }
  for(const item of nodes.values())(layers[depth(item)]??=[]).push(item);
  const flow=make('div',undefined,'learning-map-flow');
  flow.setAttribute('aria-label','依先修順序排列的學習概念');
  const details=make('div',undefined,'learning-map-details');
  const controls=new Map();
  function select(item,focus=false){
    for(const [id,control] of controls)control.setAttribute('aria-pressed',String(id===item.id));
    if(focus)controls.get(item.id)?.focus();
    const source=resources.get(item.videoId);
    details.replaceChildren(make('h4',item.title));
    if(item.description)details.append(make('p',item.description));
    if(item.prerequisites.length){
      const links=make('div',undefined,'quiz-actions');
      links.append(make('span','先修','hint'),...item.prerequisites.map(id=>{
        const parent=nodes.get(id);
        return button(parent.title,()=>select(parent,true));
      }));
      details.append(links);
    }
    if(source)details.append(button('跳到影片 '+clock(item.start)+' · '+source.title,
      ()=>onVideo(item),'btn secondary'));
    else details.append(make('p','這個節點的來源影片目前無法播放。','hint'));
  }
  layers.forEach((items,i)=>{
    const level=make('section',undefined,'learning-map-level');
    level.append(make('h4',i===0?'起點':'第 '+(i+1)+' 層'));
    for(const item of items){
      const card=button(item.title,()=>select(item),'learning-map-node');
      card.setAttribute('aria-pressed','false');
      if(item.prerequisites.length)card.append(make('small','先修：'+item.prerequisites.map(id=>nodes.get(id).title).join('、')));
      controls.set(item.id,card);
      level.append(card);
    }
    flow.append(level);
  });
  root.append(flow,details);
  select(layers[0][0]);
}

export async function mountMapEditor(root,{api,course}){
  if(!root.isConnected)return;
  const path='/api/manage/learning-map',url=path+'?'+new URLSearchParams({course});
  const status=make('p',undefined,'hint');
  status.setAttribute('role','status');
  const editor=make('textarea');
  editor.rows=11;
  editor.spellcheck=false;
  editor.setAttribute('aria-label','學習地圖 JSON');
  const file=make('input');
  file.type='file';
  file.accept='.json,application/json';
  const fileLabel=make('label','匯入學習地圖 JSON','ce-field');
  fileLabel.append(file);
  const actions=make('div',undefined,'ce-buttons');
  const preview=make('section',undefined,'learning-map-preview');
  const previewContent=make('div');
  preview.append(make('h4','草稿預覽'),previewContent);
  const published=make('p',undefined,'hint');
  const reference=make('details'),videoList=make('ul');
  reference.append(make('summary','可用的影片 ID'),videoList);
  root.append(make('h3','課程學習地圖'),published,status,fileLabel,reference,editor,actions,preview);
  let state,busy=false,base='';
  const format=value=>JSON.stringify(value,null,2);
  function message(text,error=false){
    status.textContent=text;
    status.hidden=!text;
    status.className=error?'error':'hint';
  }
  function download(){
    const address=URL.createObjectURL(new Blob([base],{type:'application/json'}));
    const link=make('a');
    link.href=address;
    link.download='learning-map.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(address),1000);
  }
  const exportJson=button('下載 JSON',download,'secondary');
  const save=button('儲存草稿',()=>void update('save'));
  const generate=button('用 AI 產生草稿',()=>void update('generate'),'secondary');
  const publish=button('發布學習地圖',()=>void update('publish'));
  actions.append(save,publish,generate,exportJson);
  function controls(){
    const dirty=editor.value!==base;
    save.disabled=!state||busy||!editor.value.trim();
    publish.disabled=!state?.draft||dirty||busy;
    generate.disabled=!state?.aiAvailable||busy;
    exportJson.disabled=!state||busy;
    file.disabled=!state||busy;
    editor.readOnly=!state||busy;
  }
  function render(data){
    state=data;
    const first=data.videos[0];
    const template={version:1,nodes:[{id:'topic-1',title:'概念名稱',description:'',prerequisites:[],videoId:first?.id??'',start:0}]};
    exportJson.textContent=data.draft?'下載草稿 JSON':'下載範例 JSON';
    videoList.replaceChildren(...data.videos.map(video=>make('li',video.title+' · '+video.id)));
    reference.hidden=!data.videos.length;
    editor.value=base=format(data.draft||template);
    published.textContent=data.published?'學生目前可查看已發布的版本。':'地圖草稿儲存後，可發布給修課學生。';
    renderLearningMap(previewContent,data.draft,data.videos,item=>{
      window.open('/?'+new URLSearchParams({course,video:item.videoId,t:String(Math.floor(item.start))}),'_blank','noopener');
    });
    controls();
  }
  async function update(action){
    if(!state||busy)return;
    busy=true;
    controls();
    message(action==='generate'?'正在依課程逐字稿生成草稿…':'正在儲存地圖…');
    try{
      const data=await api(path,{course_id:course,action,revision:state.revision,...(action==='save'?{map:editor.value}:{})});
      if(!root.isConnected)return;
      render(data);
      message(action==='publish'?'學習地圖已發布。':action==='generate'?'AI 草稿已儲存，請確認先修順序和時間點後再發布。':'草稿已儲存。');
    }catch(error){message(error.message,true);}
    finally{busy=false;controls();}
  }
  editor.addEventListener('input',controls);
  file.addEventListener('change',async()=>{
    const source=file.files[0];
    if(!source)return;
    try{
      if(source.size>200000)throw Error('學習地圖 JSON 檔案上限為 200 KB。');
      const parsed=JSON.parse((await source.text()).replace(/^\uFEFF/,''));
      if(!root.isConnected)return;
      editor.value=format(parsed);
      controls();
      message('JSON 已載入。儲存草稿後可預覽，再發布給學生。');
    }catch(error){message(error instanceof SyntaxError?'無法讀取 JSON，請檢查檔案格式。':error.message,true);}
    finally{file.value='';}
  });
  controls();
  try{const data=await api(url);if(root.isConnected){render(data);message('');}}
  catch(error){message(error.message,true);}
}
