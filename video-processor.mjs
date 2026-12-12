import {json} from './accounts.mjs';
import {mediaJobs,pendingVideoJobs,processorEnabled} from './video-jobs.mjs';

const issuer='https://token.actions.githubusercontent.com';
const audience='urn:echoclass:video-processor';
const backgroundAccount={role:'admin',id:'github-video-processor'};
const permittedActions=new Set(['claim','heartbeat','complete','youtube-captions','process-failed','mirror']);
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const encoder=new TextEncoder(),decoder=new TextDecoder();
let keyCache={keys:new Map(),readAt:0};
let keyRequest;

function unbase64(value){
  if(!/^[A-Za-z0-9_-]+$/.test(value))throw Error('Invalid encoding');
  return Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
}
async function publicKey(kid){
  const age=Date.now()-keyCache.readAt;
  if(age<3600000&&keyCache.keys.has(kid))return keyCache.keys.get(kid);
  if(age>=60000){
    keyRequest??=(async()=>{
      const res=await fetch(issuer+'/.well-known/jwks',{redirect:'error',signal:AbortSignal.timeout(5000)});
      if(!res.ok)throw Error('GitHub signing keys unavailable');
      const {keys}=await res.json();
      keyCache={readAt:Date.now(),keys:new Map(keys.filter(k=>k.kty==='RSA'&&k.alg==='RS256').map(k=>[k.kid,k]))};
    })().finally(()=>{keyRequest=undefined;});
    await keyRequest;
  }
  return keyCache.keys.get(kid);
}

export async function verifyProcessorToken(env,value){
  if(!processorEnabled(env)||typeof value!=='string'||value.length>8000)return false;
  try{
    const parts=value.split('.');
    if(parts.length!==3)return false;
    const [h,p,s]=parts;
    const header=JSON.parse(decoder.decode(unbase64(h)));
    const claims=JSON.parse(decoder.decode(unbase64(p)));
    const now=Math.floor(Date.now()/1000);
    if(header.alg!=='RS256'||typeof header.kid!=='string'||claims.iss!==issuer||claims.aud!==audience||
      claims.repository_id!==String(env.VIDEO_RUNNER_REPOSITORY_ID)||claims.workflow_ref!==env.VIDEO_RUNNER_WORKFLOW_REF||
      claims.ref!=='refs/heads/main'||!['schedule','workflow_dispatch'].includes(claims.event_name)||
      !Number.isSafeInteger(claims.exp)||claims.exp<=now||!Number.isSafeInteger(claims.iat)||claims.iat>now+30||
      claims.exp-claims.iat>900||claims.nbf>now+30)return false;
    const jwk=await publicKey(header.kid);
    if(!jwk)return false;
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,unbase64(s),encoder.encode(h+'.'+p));
  }catch{return false;}
}
async function heartbeat(db,state){
  await db.prepare(`INSERT INTO video_processor_health(id,checked_at,state) VALUES('github',?,?)
    ON CONFLICT(id) DO UPDATE SET checked_at=excluded.checked_at,state=excluded.state`).bind(Date.now(),state).run();
}

export async function processorAPI(req,env,path){
  if(!processorEnabled(env))return json({error:'背景轉錄尚未啟用。'},503);
  const match=/^Bearer (\S+)$/i.exec(req.headers.get('Authorization')??'');
  const token=req.headers.get('X-Echo-Processor-Token')??match?.[1];
  if(!token)return json({code:'PROCESSOR_TOKEN_REQUIRED',error:'請提供背景轉錄權杖。'},401);
  if(!await verifyProcessorToken(env,token))return json({code:'PROCESSOR_TOKEN_INVALID',error:'背景轉錄權杖無效。'},401);
  const db=env.DB;
  if(path==='/api/processor/jobs'&&req.method==='GET'){
    const jobs=await pendingVideoJobs(env);
    await heartbeat(db,jobs.length?'working':'idle');
    return json({jobs});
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
