import {json} from './accounts.mjs';
import {mediaJobs,pendingVideoJobs,processorEnabled} from './video-jobs.mjs';
import {embeddingPending,indexEmbeddings} from './semantic-index.mjs';

const backgroundAccount={role:'admin',id:'github-video-processor'};
const permittedActions=new Set(['claim','heartbeat','complete','youtube-captions','process-failed','mirror']);
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function validProcessorToken(configured,received){
  if(typeof received!=='string'||received.length!==configured.length)return false;
  let difference=0;
  for(let index=0;index<configured.length;index++)difference|=configured.charCodeAt(index)^received.charCodeAt(index);
  return difference===0;
}

async function heartbeat(db,state){
  await db.prepare(`INSERT INTO video_processor_health(id,checked_at,state) VALUES('github',?,?)
    ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at,state=excluded.state`).bind(Date.now(),state).run();
}

export async function processorAPI(req,env,path){
  if(!processorEnabled(env))return json({error:'背景轉錄尚未啟用。'},503);
  const token=req.headers.get('X-Echo-Processor-Token');
  if(!token)return json({code:'PROCESSOR_TOKEN_REQUIRED',error:'請提供背景轉錄權杖。'},401);
  if(!validProcessorToken(env.VIDEO_RUNNER_SECRET,token))return json({code:'PROCESSOR_TOKEN_INVALID',error:'背景轉錄權杖無效。'},401);
  const db=env.DB;
  if(path==='/api/processor/jobs'&&req.method==='GET'){
    const jobs=await pendingVideoJobs(env);
    await heartbeat(db,jobs.length?'working':'idle');
    return json({jobs,embeddingPending:await embeddingPending(env)});
  }
  if(path==='/api/processor/index-embeddings'&&req.method==='POST'){
    try{
      const indexed=await indexEmbeddings(env);
      return json({indexed,pending:await embeddingPending(env)});
    }catch{
      return json({error:'語意索引暫時無法建立。'},503);
    }
  }
  if(path==='/api/processor/report'&&req.method==='POST'){
    const data=await req.json();
    if(!['idle','verified','setup_failed'].includes(data?.state))return json({error:'工作狀態無效。'},400);
    await heartbeat(db,data.state);
    return json({ok:true});
  }
  const media=/^\/api\/processor\/media\/([\da-f-]+)$/i.exec(path);
  if(media&&req.method==='GET'&&idPattern.test(media[1])){
    const current=await db.prepare(`SELECT id,size,mime FROM video_jobs WHERE id=? AND source='file' AND uploaded_at IS NOT NULL
      AND status='processing' AND lease=? AND lease_until>=?`).bind(media[1],req.headers.get('X-Video-Lease')||'',Date.now()).first();
    if(!current)return json({error:'轉錄工作已失效。'},409);
    const entry=await env.FILES?.get(current.id);
    if(!entry)return json({error:'找不到影片檔。'},404);
    return new Response(entry.body,{headers:{'Content-Type':current.mime,'Content-Length':String(current.size),
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  const action=path.slice('/api/processor/job/'.length);
  if(path.startsWith('/api/processor/job/')&&req.method==='POST'&&permittedActions.has(action)){
    const response=await mediaJobs(req,env,backgroundAccount,'/api/manage/video-jobs/'+action);
    if(response.ok)await heartbeat(db,'working');
    return response;
  }
  return json({error:'找不到背景工作。'},404);
}
