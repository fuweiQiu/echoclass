import {json} from './accounts.mjs';
import {CHUNK,LIMIT,exactBytes} from './video-jobs.mjs';
import {beginMirror,hideOwnedVideo,mirrorPart,youtubeEnabled,youtubeId,youtubeVideoStates} from './youtube.mjs';
import {fail,first,required,rows,run,statement} from './short-scripts.mjs';

export const shortId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const mimeTypes=['video/mp4','video/quicktime','video/x-matroska','video/webm'];
const managedCourse="EXISTS(SELECT 1 FROM shorts s JOIN courses c ON c.id=s.course_id WHERE s.id=short_assets.short_id AND (?='admin' OR c.teacher_id=?))";
const wallScope=`FROM short_assets a JOIN shorts s ON s.id=a.short_id JOIN courses c ON c.id=s.course_id
  LEFT JOIN enrollments e ON e.course_id=c.id AND e.user_id=? JOIN short_asset_reviews r ON r.asset_id=a.id AND r.decision='approve'
  WHERE c.published=1 AND (c.public_demo=1 OR e.user_id IS NOT NULL)
  AND a.status='published' AND a.published_at IS NOT NULL AND a.youtube_id IS NOT NULL`;
const reviewable=['queued','processing','pending'];
const statusTTL=300000;
const displayError=error=>String(error.message||'處理暫時失敗。').slice(0,400);
const hex=bytes=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
const digest=async bytes=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));

export async function startAsset(env,user,course,script,data){
  if(script.script_state!=='approved'||script.active_version!==data.version)fail(409,'請先核准目前版本的腳本。');
  if(data.disclosure!==true||data.consent!==true||typeof data.synthetic!=='boolean')
    fail(400,'請確認 AI 揭露與數位分身同意事項。');
  if(!shortId.test(data.id??'')||!mimeTypes.includes(data.mime)||!Number.isSafeInteger(data.size)||data.size<1||data.size>LIMIT||
    !/^[a-f0-9]{64}$/i.test(data.fingerprint??''))fail(400,'請選擇 500 MiB 以內的 MP4、MOV、MKV 或 WebM。');
  const title=required(data.title,100,'YouTube 標題'),description=typeof data.description==='string'?data.description.trim():'';
  const fingerprint=data.fingerprint.toLowerCase();
  if(new TextEncoder().encode(description).length>5000)fail(400,'YouTube 說明不得超過 5,000 位元組。');
  if(!env.FILES)fail(503,'影片儲存空間尚未啟用。');
  const prior=await first(env.DB,'SELECT id,short_id,fingerprint FROM short_assets WHERE id=?',data.id);
  if(prior){
    if(prior.short_id!==script.id||prior.fingerprint!==fingerprint)fail(409,'上傳編號對應另一份檔案。');
    return {id:prior.id,chunkSize:CHUNK};
  }
  const result=await run(env.DB,`INSERT OR IGNORE INTO short_assets(id,short_id,script_version,uploader_id,title,description,mime,size,fingerprint,synthetic)
    SELECT ?,s.id,s.active_version,?,?,?,?,?,?,? FROM shorts s JOIN courses c ON c.id=s.course_id
    WHERE s.id=? AND s.script_state='approved' AND s.active_version=? AND c.id=? AND (?='admin' OR c.teacher_id=?)`,
    data.id,user.id,title,description,data.mime,data.size,fingerprint,Number(data.synthetic),
    script.id,data.version,course.id,user.role,user.id);
  if(!result.meta.changes)fail(409,'已有成品正在處理或腳本狀態已變更。');
  return {id:data.id,chunkSize:CHUNK};
}

async function assetUpload(env,user,asset){
  if(asset.upload_id)return env.FILES.resumeMultipartUpload(asset.id,asset.upload_id);
  const newUpload=await env.FILES.createMultipartUpload(asset.id,{httpMetadata:{contentType:asset.mime}});
  const changed=await run(env.DB,`UPDATE short_assets SET upload_id=? WHERE id=? AND upload_id IS NULL
    AND status='uploading' AND ${managedCourse}`,newUpload.uploadId,asset.id,user.role,user.id);
  if(changed.meta.changes)return newUpload;
  await newUpload.abort();
  const current=await first(env.DB,`SELECT upload_id FROM short_assets WHERE id=? AND status='uploading' AND ${managedCourse}`,
    asset.id,user.role,user.id);
  if(!current?.upload_id)fail(409,'上傳工作已更新。');
  return env.FILES.resumeMultipartUpload(asset.id,current.upload_id);
}

async function putPart(req,env,user,asset,index){
  if(asset.status!=='uploading')fail(409,'這份成品已結束上傳。');
  if(!Number.isInteger(index)||index<1||index>Math.ceil(asset.size/CHUNK))fail(400,'分段序號無效。');
  const known=await first(env.DB,'SELECT number FROM short_asset_parts WHERE asset_id=? AND number=?',asset.id,index);
  if(known)return {ok:true};
  const size=Math.min(CHUNK,asset.size-(index-1)*CHUNK),content=await exactBytes(req,size);
  const upload=await assetUpload(env,user,asset);
  const [part,hash]=await Promise.all([upload.uploadPart(index,content),digest(content)]);
  await run(env.DB,`INSERT OR REPLACE INTO short_asset_parts(asset_id,number,etag,size,content_hash)
    SELECT id,?,?,?,? FROM short_assets WHERE id=? AND status='uploading' AND ${managedCourse}`,
    index,part.etag,size,hash,asset.id,user.role,user.id);
  return {ok:true};
}

async function finishUpload(env,user,asset){
  if(asset.status!=='uploading')return {status:asset.status};
  const parts=await rows(env.DB,'SELECT number AS partNumber,etag,size,content_hash FROM short_asset_parts WHERE asset_id=? ORDER BY number',asset.id);
  if(!asset.upload_id||parts.length!==Math.ceil(asset.size/CHUNK)||parts.reduce((sum,p)=>sum+p.size,0)!==asset.size)
    fail(409,'還有檔案分段尚未上傳。');
  const hashes=Uint8Array.from(parts.map(p=>p.content_hash).join('').match(/../g),pair=>parseInt(pair,16));
  if(await digest(hashes)!==asset.fingerprint)fail(409,'檔案內容與原指紋不同。請取消此次上傳並重新選檔。');
  if(!await env.FILES.head(asset.id)){
    try{await env.FILES.resumeMultipartUpload(asset.id,asset.upload_id).complete(parts.map(({partNumber,etag})=>({partNumber,etag})));}
    catch(error){if(!await env.FILES.head(asset.id))throw error;}
  }
  const result=await run(env.DB,`UPDATE short_assets SET status='queued' WHERE id=? AND status='uploading' AND ${managedCourse}`,
    asset.id,user.role,user.id);
  if(!result.meta.changes&&!await first(env.DB,'SELECT id FROM short_assets WHERE id=?',asset.id)){
    await env.FILES.delete(asset.id);
    fail(409,'成品已取消。');
  }
  return {status:'queued',youtubeEnabled:youtubeEnabled(env)};
}

async function privateVideo(env,asset){
  if(!asset.youtube_id)return true;
  try{
    await hideOwnedVideo(env,asset.youtube_id,asset.synthetic);
    await run(env.DB,`UPDATE short_assets SET privacy_pending=0,provider_error=NULL
      WHERE id=? AND status IN ('returned','archived')`,asset.id);
    return true;
  }catch(error){
    await run(env.DB,'UPDATE short_assets SET provider_error=? WHERE id=?',displayError(error),asset.id);
    return false;
  }
}

async function applyProcessing(env,asset,lease){
  const info=(await youtubeVideoStates(env,[asset.youtube_id])).get(asset.youtube_id);
  if(!info)throw Error('YouTube 尚未回傳此成品的狀態。');
  if(info.failed)throw Error('YouTube 無法處理此成品，請確認頻道狀態或退回並重新上傳。');
  if(info.privacy!=='unlisted')throw Error('YouTube 成品目前並非不公開。請檢查 OAuth 專案審核與影片設定，再重新檢查。');
  const db=env.DB;
  const approved="EXISTS(SELECT 1 FROM short_asset_reviews WHERE asset_id=short_assets.id AND decision='approve')";
  const changed=await run(db,`UPDATE short_assets SET playable=?,checked_at=?,provider_error=NULL,
    status=CASE WHEN ? AND ${approved} THEN 'published' WHEN ? THEN 'pending' ELSE 'processing' END,
    published_at=CASE WHEN ? AND ${approved} THEN COALESCE(published_at,CURRENT_TIMESTAMP) ELSE NULL END
    WHERE id=? AND lease=? AND status IN ('processing','pending')`,
    Number(info.playable),Date.now(),Number(info.playable),Number(info.playable),Number(info.playable),asset.id,lease);
  if(!changed.meta.changes)fail(409,'成品狀態已變更。');
}

async function syncAsset(env,user,asset,retry){
  if(!youtubeEnabled(env))fail(503,'YouTube OAuth 尚未設定。已上傳的站內成品仍可預覽與審核。');
  if(['returned','archived'].includes(asset.status))
    return {status:asset.status,privacyPending:asset.privacy_pending&&!await privateVideo(env,asset)};
  if(!reviewable.includes(asset.status))fail(409,'這份成品目前無法同步。');
  if(asset.provider_error&&!retry)fail(409,'請用「重試 YouTube」接續原上傳或重新檢查。');
  const db=env.DB,lease=crypto.randomUUID(),now=Date.now();
  const claimed=await run(db,`UPDATE short_assets SET lease=?,lease_until=? WHERE id=? AND status IN ('queued','processing','pending')
    AND (lease IS NULL OR lease_until<?) AND ${managedCourse}`,lease,now+150000,asset.id,now,user.role,user.id);
  if(!claimed.meta.changes)fail(409,'此成品正在同步，請稍後重新整理。');
  try{
    asset=await first(db,'SELECT * FROM short_assets WHERE id=? AND lease=?',asset.id,lease);
    if(asset.status==='queued'){
      if(!asset.mirror_session){
        const session=await beginMirror(env,asset);
        const saved=await run(db,'UPDATE short_assets SET mirror_session=? WHERE id=? AND lease=?',session,asset.id,lease);
        if(!saved.meta.changes)fail(409,'成品已更新。');
        asset.mirror_session=session;
        retry=false;
      }
      // Resuming a failed request probes the existing YouTube session. Never silently open a second session.
      const part=await mirrorPart(env,asset,CHUNK,retry,true);
      const remote=part.url?youtubeId(part.url):null;
      const saved=await run(db,`UPDATE short_assets SET mirror_offset=?,youtube_id=?,status=?,provider_error=NULL
        WHERE id=? AND lease=?`,part.offset,remote,remote?'processing':'queued',asset.id,lease);
      if(!saved.meta.changes)fail(409,'成品已更新。');
      if(!remote)return {status:'queued',offset:part.offset};
      asset.youtube_id=remote;
    }
    await applyProcessing(env,asset,lease);
    return await first(db,'SELECT status,mirror_offset AS offset FROM short_assets WHERE id=?',asset.id);
  }catch(error){
    await run(db,'UPDATE short_assets SET provider_error=? WHERE id=? AND lease=?',displayError(error),asset.id,lease);
    fail(error.status||502,displayError(error));
  }finally{
    await run(db,'UPDATE short_assets SET lease=NULL,lease_until=NULL WHERE id=? AND lease=?',asset.id,lease);
  }
}

async function decideAsset(env,user,asset,data){
  if(!['approve','reject'].includes(data.decision))fail(400,'請選擇成品審核結果。');
  const reason=data.decision==='reject'?required(data.reason,800,'退回原因'):'';
  if(data.version!==asset.script_version||!reviewable.includes(asset.status))fail(409,'成品版本或狀態已更新，請重新載入。');
  const db=env.DB,reject=data.decision==='reject';
  const result=await db.batch([
    statement(db,`INSERT OR IGNORE INTO short_asset_reviews(asset_id,decision,reason,actor_id)
      SELECT id,?,?,? FROM short_assets WHERE id=? AND script_version=? AND status IN ('queued','processing','pending')
      AND (lease IS NULL OR lease_until<?) AND ${managedCourse}`,data.decision,reason,user.id,asset.id,data.version,Date.now(),user.role,user.id)
  ]);
  if(!result[0].meta.changes)fail(409,'此成品已審核或正在同步，請重新載入。');
  if(reject){
    const current=await first(db,'SELECT * FROM short_assets WHERE id=?',asset.id);
    return {status:'returned',privacyPending:Boolean(current?.privacy_pending)&&!await privateVideo(env,current)};
  }
  const current=await first(db,'SELECT status,youtube_id FROM short_assets WHERE id=?',asset.id);
  // The processing check publishes only after a fresh confirmation from YouTube.
  if(current?.youtube_id&&youtubeEnabled(env)){
    try{return await syncAsset(env,user,{...asset,...current,provider_error:null},true);}
    catch{return {status:'approved'};}
  }
  return {status:'approved'};
}

async function preview(req,env,asset){
  if(asset.status==='uploading')fail(409,'站內上傳尚未完成。');
  const range=req.headers.get('range'),match=range&&/^bytes=(\d*)-(\d*)$/.exec(range);
  const suffix=match&&!match[1]&&Number(match[2]);
  const start=match?(suffix?Math.max(0,asset.size-suffix):Number(match[1])):0;
  const end=match&&!suffix&&match[2]?Math.min(asset.size-1,Number(match[2])):asset.size-1;
  if(range&&(!match||!match[1]&&!suffix||start>end||start>=asset.size))
    return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+asset.size}});
  const length=end-start+1;
  const entry=await env.FILES?.get(asset.id,range?{range:{offset:start,length}}:undefined);
  if(!entry)fail(404,'找不到站內成品。');
  const headers={'Content-Type':asset.mime,'Content-Length':String(length),'Accept-Ranges':'bytes',
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
  if(range)headers['Content-Range']=`bytes ${start}-${end}/${asset.size}`;
  return new Response(req.method==='HEAD'?null:entry.body,{status:range?206:200,headers});
}

export async function assetAPI(req,env,user,path){
  if(!user||!['teacher','admin'].includes(user.role))fail(403,'需要正式的教師或管理員權限。');
  const match=/^\/api\/short-assets\/([0-9a-f-]+)(?:\/([a-z-]+))?(?:\/(\d+))?$/i.exec(path);
  if(!match||!shortId.test(match[1]))fail(404,'找不到成品。');
  const [,_id,action,index]=match;
  const asset=await first(env.DB,`SELECT short_assets.* FROM short_assets WHERE id=? AND ${managedCourse}`,_id,user.role,user.id);
  if(!asset)fail(404,'找不到成品。');
  if(action==='preview'&&['GET','HEAD'].includes(req.method))return preview(req,env,asset);
  if(action==='part'&&req.method==='PUT')return json(await putPart(req,env,user,asset,Number(index)));
  if(req.method!=='POST')fail(405,'不支援此操作。');
  if(action==='resume'){
    const data=await req.json();
    if(asset.status!=='uploading'||typeof data?.fingerprint!=='string'||data.fingerprint.toLowerCase()!==asset.fingerprint||data.size!==asset.size)
      fail(409,'請選擇與原本相同的成品檔案。');
    const parts=await rows(env.DB,'SELECT number FROM short_asset_parts WHERE asset_id=?',asset.id);
    return json({numbers:parts.map(p=>p.number),chunkSize:CHUNK});
  }
  if(action==='complete')return json(await finishUpload(env,user,asset));
  if(action==='sync')return json(await syncAsset(env,user,asset,(await req.json())?.retry===true));
  if(action==='decision')return json(await decideAsset(env,user,asset,await req.json()));
  if(action==='archive'){
    const changed=await run(env.DB,`UPDATE short_assets SET status='archived',playable=0,privacy_pending=1
      WHERE id=? AND (status='published' OR status IN ('queued','processing','pending') AND EXISTS(
        SELECT 1 FROM short_asset_reviews WHERE asset_id=short_assets.id AND decision='approve'))
      AND (lease IS NULL OR lease_until<?) AND ${managedCourse}`,asset.id,Date.now(),user.role,user.id);
    if(!changed.meta.changes)fail(409,'只有已核准的成品可以封存，請確認同步已結束。');
    if(!asset.youtube_id)await run(env.DB,'UPDATE short_assets SET privacy_pending=0 WHERE id=?',asset.id);
    return json({status:'archived',privacyPending:Boolean(asset.youtube_id)&&!await privateVideo(env,asset)});
  }
  if(action==='cancel'){
    const changed=await run(env.DB,`UPDATE short_assets SET status='archived' WHERE id=? AND
      status='uploading' AND ${managedCourse}`,asset.id,user.role,user.id);
    if(!changed.meta.changes)fail(409,'只能取消尚未完成站內上傳的成品。');
    if(asset.upload_id)await env.FILES.resumeMultipartUpload(asset.id,asset.upload_id).abort().catch(()=>{});
    await env.FILES.delete(asset.id).catch(()=>{});
    return json({status:'archived'});
  }
  fail(404,'找不到成品操作。');
}

function decodeCursor(value){
  if(!value)return null;
  try{
    const [time,id]=JSON.parse(atob(value.replaceAll('-','+').replaceAll('_','/')));
    if(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time)&&shortId.test(id))return {time,id};
  }catch{}
  fail(400,'短影音分頁游標無效。');
}

async function refreshStates(env,items){
  const stale=items.filter(item=>Date.now()-item.checked_at>=statusTTL);
  if(!stale.length)return items.filter(item=>item.playable);
  try{
    const lookup=await youtubeVideoStates(env,[...new Set(stale.map(item=>item.youtube_id))]);
    const now=Date.now();
    await env.DB.batch(stale.map(item=>{
      item.playable=Number(lookup.get(item.youtube_id)?.playable===true);
      return statement(env.DB,'UPDATE short_assets SET playable=?,checked_at=? WHERE id=? AND status=\'published\' AND youtube_id=?',
        item.playable,now,item.id,item.youtube_id);
    }));
    return items.filter(item=>item.playable);
  }catch{
    return items.filter(item=>!stale.includes(item)&&item.playable);
  }
}

function clipPublic({id,title,description,youtube_id,course_id,course_title,published_at}){
  return {id,title,description,youtube_id,course_id,course_title,published_at};
}

export async function shortWall(req,env,user,path='/api/shorts',courseFilter=''){
  if(!user||user.role!=='student')fail(403,'請以學生身分登入。');
  if(req.method!=='GET')fail(405,'不支援此操作。');
  const params=new URL(req.url).searchParams,single=path.split('/')[3];
  const cursor=decodeCursor(params.get('cursor')??''),course=courseFilter||params.get('course')||'';
  if(course.length>120||single&&!shortId.test(single))fail(400,'短影音識別資料無效。');
  if(!youtubeEnabled(env)){
    if(single)fail(404,'找不到可播放的短影音。');
    return {items:[],next:null};
  }
  const result=await rows(env.DB,`SELECT a.id,a.title,a.description,a.youtube_id,a.published_at,a.playable,a.checked_at,
    c.id course_id,c.title course_title ${wallScope}
    AND (?='' OR c.id=?) AND (?='' OR a.id=?)
    AND (?='' OR a.published_at<? OR a.published_at=? AND a.id<?)
    ORDER BY a.published_at DESC,a.id DESC LIMIT 13`,user.id,course,course,single||'',single||'',
    cursor?.time||'',cursor?.time||'',cursor?.time||'',cursor?.id||'');
  const page=result.slice(0,12),items=(await refreshStates(env,page)).map(clipPublic);
  if(single){
    if(!items.length)fail(404,'這支短片目前無法播放，或你沒有課程存取權。');
    return items[0];
  }
  const end=page.at(-1);
  const next=result.length>12?btoa(JSON.stringify([end.published_at,end.id])).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,''):null;
  return {items,next};
}

export async function shortView(req,env,user){
  if(!user||user.role!=='student')fail(403,'需要正式學生帳號。');
  if(req.method!=='POST')fail(405,'不支援此操作。');
  const data=await req.json();
  if(!shortId.test(data?.id??'')||!shortId.test(data?.view??''))fail(400,'短影音識別資料無效。');
  const visible=await first(env.DB,`SELECT a.id ${wallScope} AND a.id=? AND a.playable=1`,user.id,data.id);
  if(!visible)fail(403,'短片目前無法觀看。');
  await run(env.DB,`INSERT OR IGNORE INTO activity_events(id,kind,user_id,user_name,course_id,course_title)
    SELECT ?,'short_view',?,?,c.id,c.title ${wallScope} AND a.id=? AND a.playable=1`,
    'short:'+user.id+':'+data.view,user.id,user.name,user.id,data.id);
  return json({ok:true});
}
