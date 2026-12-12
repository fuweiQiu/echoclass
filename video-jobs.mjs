import {contentChange} from './video-library.mjs';
import {canManageCourse,readCourse} from './courses.mjs';
import {parseCaptions} from './teacher.mjs';
import {authorizedCaptions,beginMirror,mirrorPart,youtubeEnabled,youtubeId,youtubeURL} from './youtube.mjs';

export const CHUNK=8*1024*1024;
export const LIMIT=500*1024*1024;
export const processorEnabled=env=>Boolean(env.VIDEO_RUNNER_REPOSITORY_ID&&env.VIDEO_RUNNER_WORKFLOW_REF);
const LEASE_MS=120000;
const formats={
  mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',mkv:'video/x-matroska',
  webm:'video/webm',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav'
};
const idPattern=/^[\da-f-]{36}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const stmt=(db,sql,...values)=>db.prepare(sql).bind(...values);
const first=(db,sql,...values)=>stmt(db,sql,...values).first();
const run=(db,sql,...values)=>stmt(db,sql,...values).run();
const all=async(db,sql,...values)=>(await stmt(db,sql,...values).all()).results;
const media=id=>'/api/manage/media/'+id;
const uuid=()=>crypto.randomUUID();
const message=e=>String(e?.message||'處理未成功。').slice(0,300);

async function guard(db,user,id){
  if(!user||user.demo||!['teacher','admin'].includes(user.role))fail(403,'需使用正式教師或管理員帳號。');
  if(!canManageCourse(await readCourse(db,id),user))fail(403,'沒有此課程的管理權。');
}
async function findJob(db,user,id){
  const job=await first(db,'SELECT * FROM video_jobs WHERE id=?',String(id||''));
  if(!job)fail(404,'找不到影片工作。');
  await guard(db,user,job.course_id);
  return job;
}
async function readJSON(req){
  const body=await req.json();
  if(!body||Array.isArray(body)||typeof body!=='object')fail(400,'資料格式錯誤。');
  return body;
}
async function expire(db,course){
  await run(db,`UPDATE video_jobs SET status='failed',failure_stage='processing',lease=NULL,error='轉錄工作中斷或已逾時，可單獨重試。',updated_at=?
    WHERE (? IS NULL OR course_id=?) AND status='processing' AND lease_until<?`,Date.now(),course,course,Date.now());
}
export async function pendingVideoJobs(env){
  const db=env.DB,mirror=Number(youtubeEnabled(env));
  await expire(db,null);
  return all(db,`SELECT j.id,j.source,CASE WHEN j.status='queued' THEN 'process' ELSE 'mirror' END action
    FROM video_jobs j JOIN courses c ON c.id=j.course_id WHERE c.teacher_id<>'system'
      AND (j.status='queued' OR (?=1 AND j.status='completed' AND j.uploaded_at IS NOT NULL
        AND (j.mirror_status='pending' OR (j.mirror_status='uploading' AND j.mirror_until<?))))
    ORDER BY CASE WHEN j.status='queued' THEN 0 ELSE 1 END,j.updated_at,j.rowid LIMIT 16`,mirror,Date.now());
}
async function list(db,course,only=null){
  const batches=only?await all(db,'SELECT id,created_at FROM video_batches WHERE id=? AND course_id=?',only,course):
    await all(db,'SELECT id,created_at FROM video_batches WHERE course_id=? ORDER BY rowid DESC LIMIT 30',course);
  if(!batches.length)return [];
  const ids=batches.map(b=>b.id);
  const jobs=await all(db,`SELECT j.id,j.batch_id,j.title,j.source,j.name,j.size,j.fingerprint,j.status,j.progress,j.error,j.failure_stage,
      j.attempt,j.mirror_status,j.mirror_offset,j.mirror_url,j.mirror_error,j.updated_at,j.uploaded_at,
      COALESCE((SELECT SUM(p.size) FROM video_parts p WHERE p.job_id=j.id),0) received
    FROM video_jobs j WHERE j.batch_id IN (${ids.map(()=>'?').join(',')}) ORDER BY j.rowid`,...ids);
  return batches.map(b=>({...b,jobs:jobs.filter(job=>job.batch_id===b.id)}));
}
function mediaInput(item){
  const title=String(item?.title||'').trim().slice(0,180);
  if(!title)fail(400,'請填寫影片名稱。');
  if(item.source==='youtube'){
    const youtube=youtubeId(item.url);
    if(!youtube)fail(400,'請提供有效的 YouTube 影片連結。');
    return {title,source:'youtube',youtube,url:youtubeURL(youtube)};
  }
  const name=String(item.name||'').trim().slice(0,255),mime=formats[name.split('.').pop()?.toLowerCase()];
  if(item.source!=='file'||!mime)fail(400,'支援 MP4、MOV、MKV、WebM、MP3、M4A 和 WAV。');
  if(!Number.isSafeInteger(item.size)||item.size<1||item.size>LIMIT)fail(413,'每支本機影片不得超過 500 MB。');
  if(!/^[\da-f]{64}$/i.test(item.fingerprint||''))fail(400,'缺少檔案指紋，請重新選檔。');
  return {title,source:'file',name,mime,size:item.size,fingerprint:item.fingerprint};
}
async function newBatch(env,user,data){
  const db=env.DB,id=data.id,course=data.course_id;
  await guard(db,user,course);
  if(!idPattern.test(id||'')||!Array.isArray(data.items)||!data.items.length||data.items.length>10)
    fail(400,'每個批次需包含 1 至 10 支影片。');
  if((await list(db,course,id)).length)return (await list(db,course,id))[0];
  const inputs=data.items.map((item,index)=>{
    try{return mediaInput(item);}
    catch(error){
      if(!error.status)throw error;
      return {source:item?.source==='youtube'?'youtube':'file',title:String(item?.title||'第 '+(index+1)+' 支影片').trim().slice(0,180),
        name:typeof item?.name==='string'?item.name.slice(0,255):null,error:message(error)};
    }
  });
  if(inputs.some(x=>x.source==='file'&&!x.error)&&!env.FILES)fail(503,'尚未啟用影片儲存空間。');
  const mirror=data.mirror===true;
  if(mirror&&!youtubeEnabled(env))fail(503,'尚未設定 YouTube OAuth。');
  const now=Date.now();
  const existing=await all(db,'SELECT v.url,v.youtube_id FROM course_video_scope m JOIN videos v ON v.id=m.video_id WHERE m.course_id=?',course);
  const ids=new Set(existing.map(v=>v.youtube_id||youtubeId(v.url)).filter(Boolean));
  const inserts=[stmt(db,'INSERT INTO video_batches(id,course_id,owner_id) VALUES(?,?,?)',id,course,user.id)];
  for(const input of inputs){
    const jid=uuid();
    if(input.error){
      inserts.push(stmt(db,`INSERT INTO video_jobs(id,batch_id,course_id,title,source,name,status,error,failure_stage,updated_at)
        VALUES(?,?,?,?,?,?,'failed',?,'validation',?)`,jid,id,course,input.title,input.source,input.name,input.error,now));
    }else if(input.source==='youtube'){
      const duplicate=ids.has(input.youtube);
      ids.add(input.youtube);
      if(!duplicate)inserts.push(stmt(db,'INSERT OR IGNORE INTO videos(id,course_id,title,url,youtube_id) VALUES(?,?,?,?,?)',jid,course,input.title,input.url,input.youtube));
      inserts.push(stmt(db,`INSERT INTO video_jobs(id,batch_id,course_id,title,source,source_url,youtube_id,mirror_status,status,error,failure_stage,updated_at)
        SELECT ?,?,?,?,'youtube',?,?,'off',CASE WHEN valid THEN 'queued' ELSE 'failed' END,
          CASE WHEN valid=0 THEN '此課程已有相同 YouTube 影片。' END,CASE WHEN valid=0 THEN 'duplicate' END,?
        FROM (SELECT EXISTS(SELECT 1 FROM videos WHERE id=?) valid)`,jid,id,course,input.title,input.url,input.youtube,now,jid));
    }else{
      inserts.push(stmt(db,`INSERT INTO video_jobs(id,batch_id,course_id,title,source,mirror_status,name,mime,size,fingerprint,status,updated_at)
        VALUES(?,?,?,?,'file',?,?,?,?,?,'uploading',?)`,jid,id,course,input.title,mirror&&!input.mime.startsWith('audio/')?'pending':'off',input.name,input.mime,input.size,input.fingerprint,now));
    }
  }
  try{await db.batch(inserts);}
  catch(error){
    const replay=await list(db,course,id);
    if(replay.length)return replay[0];
    if(/unique constraint.*videos/i.test(error.message))fail(409,'課程已有相同 YouTube 影片，請重新選擇。');
    throw error;
  }
  return (await list(db,course,id))[0];
}

async function getUpload(env,job){
  if(job.upload_id)return env.FILES.resumeMultipartUpload(job.id,job.upload_id);
  const created=await env.FILES.createMultipartUpload(job.id,{httpMetadata:{contentType:job.mime}});
  const result=await run(env.DB,"UPDATE video_jobs SET upload_id=? WHERE id=? AND status='uploading' AND upload_id IS NULL",created.uploadId,job.id);
  if(result.meta.changes)return created;
  await created.abort();
  const stored=await first(env.DB,'SELECT upload_id FROM video_jobs WHERE id=?',job.id);
  if(!stored?.upload_id)fail(409,'上傳工作已變更。');
  return env.FILES.resumeMultipartUpload(job.id,stored.upload_id);
}
export async function exactBytes(request,expected){
  const body=new Uint8Array(expected),reader=request.body?.getReader();
  if(!reader)fail(400,'缺少上傳內容。');
  let position=0;
  try{
    while(true){
      const chunk=await reader.read();
      if(chunk.done)break;
      if(position+chunk.value.length>expected)fail(413,'檔案分段大小不符。');
      body.set(chunk.value,position);position+=chunk.value.length;
    }
    if(position!==expected)fail(400,'檔案分段不完整。');
  }finally{await reader.cancel().catch(()=>{});}
  return body;
}
async function putPart(req,env,job,number){
  if(job.source!=='file'||job.uploaded_at||job.status!=='uploading')fail(409,'這支影片目前無法上傳。');
  const index=Number(number),count=Math.ceil(job.size/CHUNK);
  if(!Number.isInteger(index)||index<1||index>count)fail(400,'分段序號無效。');
  const expected=Math.min(CHUNK,job.size-(index-1)*CHUNK);
  const past=await first(env.DB,'SELECT number FROM video_parts WHERE job_id=? AND number=?',job.id,index);
  if(past)return json({ok:true});
  const content=await exactBytes(req,expected);
  const upload=await getUpload(env,job);
  const part=await upload.uploadPart(index,content);
  await run(env.DB,'INSERT OR REPLACE INTO video_parts(job_id,number,etag,size) VALUES(?,?,?,?)',job.id,index,part.etag,expected);
  return json({ok:true});
}
async function finishUpload(env,job){
  if(job.uploaded_at)return;
  if(job.source!=='file'||job.status!=='uploading'||!job.upload_id)fail(409,'上傳尚未開始。');
  const db=env.DB;
  const parts=await all(db,'SELECT number,etag,size FROM video_parts WHERE job_id=? ORDER BY number',job.id);
  if(parts.length!==Math.ceil(job.size/CHUNK)||parts.reduce((sum,p)=>sum+p.size,0)!==job.size)
    fail(409,'還有檔案片段尚未上傳。');
  const stored=await env.FILES.head(job.id);
  if(!stored){
    try{await env.FILES.resumeMultipartUpload(job.id,job.upload_id).complete(parts.map(p=>({partNumber:p.number,etag:p.etag})));}
    catch(e){if(!(await env.FILES.head(job.id)))throw e;}
  }
  try{
    await db.batch([
      stmt(db,'INSERT OR IGNORE INTO media_files(id,course_id,kind,mime,size) VALUES(?,?,?,?,?)',job.id,job.course_id,'lesson',job.mime,job.size),
      stmt(db,'INSERT OR IGNORE INTO videos(id,course_id,title,url) VALUES(?,?,?,?)',job.id,job.course_id,job.title,media(job.id)),
      stmt(db,"UPDATE video_jobs SET uploaded_at=?,status='queued',failure_stage=NULL,error=NULL,updated_at=? WHERE id=? AND status='uploading' AND uploaded_at IS NULL",Date.now(),Date.now(),job.id)
    ]);
  }catch(e){
    if(!await readCourse(db,job.course_id))await env.FILES.delete(job.id);
    throw e;
  }
}
async function claim(db,job){
  const token=uuid();
  const result=await run(db,`UPDATE video_jobs SET status='processing',attempt=attempt+1,lease=?,lease_until=?,progress=0,updated_at=?
    WHERE id=? AND status='queued'`,token,Date.now()+LEASE_MS,Date.now(),job.id);
  if(!result.meta.changes)fail(409,'這支影片正在其他分頁處理，或狀態已更新。');
  return token;
}
async function requireLease(db,job,token){
  const current=await first(db,"SELECT id FROM video_jobs WHERE id=? AND status='processing' AND lease=? AND lease_until>=?",job.id,String(token||''),Date.now());
  if(!current)fail(409,'處理工作已失效，請重新整理目前進度。');
}
async function markFailed(db,job,token,error){
  await run(db,`UPDATE video_jobs SET status='failed',lease=NULL,error=?,failure_stage='processing',updated_at=?
    WHERE id=? AND status='processing' AND lease=? AND lease_until>=?`,message({message:error}),Date.now(),job.id,token,Date.now());
}
async function saveTranscript(db,job,token,captions){
  await requireLease(db,job,token);
  const segments=parseCaptions(captions),commit=uuid();
  const guard="EXISTS(SELECT 1 FROM video_jobs WHERE id=? AND status='completed' AND lease=?)";
  const commands=[
    stmt(db,`UPDATE video_jobs SET status='completed',progress=100,lease=?,lease_until=NULL,error=NULL,failure_stage=NULL,updated_at=?
      WHERE id=? AND status='processing' AND lease=? AND lease_until>=?`,commit,Date.now(),job.id,token,Date.now()),
    stmt(db,'DELETE FROM segments WHERE video_id=? AND '+guard,job.id,job.id,commit)
  ];
  for(let i=0;i<segments.length;i+=18){
    const group=segments.slice(i,i+18);
    commands.push(stmt(db,'WITH incoming(id,video_id,start,end,text) AS (VALUES '+group.map(()=>'(?,?,?,?,?)').join(',')+
      ') INSERT INTO segments SELECT * FROM incoming WHERE '+guard,...group.flatMap(row=>[uuid(),job.id,row.start,row.end,row.text]),job.id,commit));
  }
  commands.push(...contentChange(db,job.id,guard,[job.id,commit]));
  commands.push(stmt(db,`INSERT OR IGNORE INTO platform_announcements(id,title,body,course_id)
    SELECT ?,'教材已可觀看與提問',?,? WHERE `+guard,'video-ready-'+job.id,job.title,job.course_id,job.id,commit));
  const result=await db.batch(commands);
  if(!result[0].meta.changes)fail(409,'影片處理狀態已變更。');
  return {segments:segments.length};
}
async function mirrorStep(env,job,retry){
  if(!youtubeEnabled(env))fail(503,'尚未設定 YouTube OAuth。');
  if(job.source!=='file'||!job.uploaded_at||job.mirror_status==='off')fail(409,'此影片未啟用 YouTube 上傳。');
  if(job.mirror_status==='completed')return {status:'completed'};
  if(job.status!=='completed')fail(409,'教材處理完成後才會同步 YouTube。');
  if(job.mirror_status==='failed'&&!retry)fail(409,'請使用單支重試。');
  const token=uuid(),db=env.DB,now=Date.now();
  const taken=await run(db,`UPDATE video_jobs SET mirror_lease=?,mirror_until=?,mirror_status='uploading',mirror_error=NULL
    WHERE id=? AND mirror_status IN ('pending','uploading','failed') AND (mirror_until IS NULL OR mirror_until<?)`,token,now+90000,job.id,now);
  if(!taken.meta.changes)fail(409,'YouTube 正在其他分頁上傳。');
  try{
    const resumeExisting=!!job.mirror_session;
    if(!job.mirror_session){
      job.mirror_session=await beginMirror(env,job);
      await run(db,'UPDATE video_jobs SET mirror_session=? WHERE id=? AND mirror_lease=?',job.mirror_session,job.id,token);
    }
    const next=await mirrorPart(env,job,CHUNK,(retry||job.mirror_status==='uploading')&&resumeExisting);
    const oldId=job.mirror_url?youtubeId(job.mirror_url):null;
    const nextId=next.url?youtubeId(next.url):null;
    const status=next.url?'completed':'pending';
    await db.batch([
      stmt(db,`UPDATE video_jobs SET mirror_status=?,mirror_offset=?,mirror_url=?,mirror_lease=NULL,mirror_until=NULL,mirror_error=NULL
        WHERE id=? AND mirror_lease=?`,status,next.offset,next.url||null,job.id,token),
      ...(nextId&&nextId!==oldId?[stmt(db,`UPDATE OR IGNORE videos SET url=?,youtube_id=? WHERE id=? AND EXISTS(
        SELECT 1 FROM video_jobs WHERE id=? AND mirror_status='completed' AND mirror_url=?
      )`,next.url,nextId,job.id,job.id,next.url)]:[])
    ]);
    return {status};
  }catch(e){
    const expired=/（(404|410)）/.test(e.message);
    await run(db,`UPDATE video_jobs SET mirror_status='failed',mirror_error=?,mirror_lease=NULL,mirror_until=NULL,
      mirror_session=CASE WHEN ? THEN NULL ELSE mirror_session END,mirror_offset=CASE WHEN ? THEN 0 ELSE mirror_offset END
      WHERE id=? AND mirror_lease=?`,message(e),expired?1:0,expired?1:0,job.id,token);
    return {status:'failed',error:message(e)};
  }
}
export async function mediaJobs(req,env,user,path){
  try{
    const db=env.DB,url=new URL(req.url),action=path.split('/').at(-1);
    if(!user||user.demo)fail(403,'請先以教師或管理員帳號登入。');
    if(req.method==='GET'&&action==='list'){
      const course=url.searchParams.get('course')||'';
      await guard(db,user,course);await expire(db,course);
      return json({batches:await list(db,course),chunkSize:CHUNK,youtubeEnabled:youtubeEnabled(env),backgroundEnabled:processorEnabled(env)});
    }
    if(req.method==='PUT'&&action==='part'){
      const job=await findJob(db,user,url.searchParams.get('id'));
      return await putPart(req,env,job,url.searchParams.get('number'));
    }
    if(req.method!=='POST')fail(405,'不支援此操作。');
    const data=await readJSON(req);
    if(action==='create')return json(await newBatch(env,user,data),201);
    const job=await findJob(db,user,data.id);
    if(action==='upload-state'){
      if(job.source!=='file'||job.fingerprint!==data.fingerprint)fail(400,'請選擇與原先相同的檔案。');
      if(job.status==='failed'&&job.failure_stage==='upload')
        await run(db,"UPDATE video_jobs SET status='uploading',error=NULL,failure_stage=NULL,updated_at=? WHERE id=? AND status='failed' AND failure_stage='upload'",Date.now(),job.id);
      return json({uploaded:!!job.uploaded_at,numbers:(await all(db,'SELECT number FROM video_parts WHERE job_id=?',job.id)).map(p=>p.number)});
    }
    if(action==='upload-failed'){
      await run(db,"UPDATE video_jobs SET status='failed',failure_stage='upload',error=?,updated_at=? WHERE id=? AND status='uploading'",
        typeof data.error==='string'?data.error.slice(0,300):'上傳已中斷。',Date.now(),job.id);
      return json({ok:true});
    }
    if(action==='uploaded'){await finishUpload(env,job);return json({ok:true});}
    if(action==='claim')return json({token:await claim(db,job),source:job.source,url:job.source==='file'?media(job.id):job.source_url});
    if(action==='heartbeat'){
      const progress=Math.max(0,Math.min(99,Math.round(Number(data.progress)||0)));
      await requireLease(db,job,data.token);
      await run(db,"UPDATE video_jobs SET lease_until=?,progress=MAX(progress,?),updated_at=? WHERE id=? AND status='processing' AND lease=?",Date.now()+LEASE_MS,progress,Date.now(),job.id,data.token);
      return json({ok:true});
    }
    if(action==='complete')return json(await saveTranscript(db,job,data.token,data.captions));
    if(action==='youtube-captions'){
      await requireLease(db,job,data.token);
      if(job.source!=='youtube')fail(400,'這支影片不是 YouTube 來源。');
      try{return json(await saveTranscript(db,job,data.token,await authorizedCaptions(env,job.youtube_id)));}
      catch(e){await markFailed(db,job,data.token,message(e));fail(e.status||422,message(e));}
    }
    if(action==='process-failed'){
      await markFailed(db,job,data.token,typeof data.error==='string'?data.error:'轉錄失敗。');
      return json({ok:true});
    }
    if(action==='retry'){
      await expire(db,job.course_id);
      const result=await run(db,"UPDATE video_jobs SET status='queued',progress=0,lease=NULL,lease_until=NULL,error=NULL,failure_stage=NULL,updated_at=? WHERE id=? AND status='failed' AND failure_stage='processing'",Date.now(),job.id);
      if(!result.meta.changes)fail(409,'只有處理失敗的影片可以重新排程。');
      return json({ok:true});
    }
    if(action==='mirror')return json(await mirrorStep(env,job,data.retry===true));
    fail(404,'找不到此操作。');
  }catch(error){
    if(!error.status&&!(error instanceof SyntaxError))console.error('Video batch:',error.name,error.message);
    return json({error:error.status?error.message:error instanceof SyntaxError?'資料格式錯誤。':'影片工作未完成，請重新整理後再試。'},error.status|| (error instanceof SyntaxError?400:500));
  }
}

