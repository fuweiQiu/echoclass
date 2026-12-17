import {json} from './accounts.mjs';

const kinds=['access','correct','restrict','delete','accessibility','other'];
const states=['received','processing','closed'];
const day=86400000;
const clock=()=>Date.now();
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const trim=value=>typeof value==='string'?value.trim():'';

export function privacyOperator(env){
  return trim(env.PRIVACY_OPERATOR_NAME).slice(0,120)||'回課 EchoClass 專案團隊';
}

async function smallJSON(req){
  const reader=req.body?.getReader();
  if(!reader)return null;
  const decoder=new TextDecoder(),limit=8192;
  let size=0,text='';
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>limit){await reader.cancel();return null;}
    text+=decoder.decode(value,{stream:true});
  }
  try{return JSON.parse(text+decoder.decode());}catch{return null;}
}

export async function privacyAPI(req,db,user,path){
  if(path==='/api/privacy-request'&&req.method==='POST'){
    const data=await smallJSON(req);
    const kind=data?.kind,email=trim(data?.email).toLowerCase(),details=trim(data?.details);
    if(!kinds.includes(kind)||email.length>200||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||!details||details.length>1500)
      return json({error:'請選擇申請類別，填寫有效的聯絡電子郵件和 1,500 字以內的說明。'},400);
    const now=clock();
    const address=req.headers.get('CF-Connecting-IP')||'local';
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('privacy|'+Math.floor(now/day)+'|'+address));
    const key='privacy:'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    const results=await db.batch([
      stmt(db,'DELETE FROM auth_limits WHERE expires<=?',now),
      stmt(db,`INSERT INTO auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=MIN(attempts+1,9)`,key,now+day),
    ]);
    const id=crypto.randomUUID();
    if(!results[1].meta.changes)return json({error:'目前無法受理，請稍後再試。'},503);
    const saved=await stmt(db,`INSERT INTO privacy_requests(id,kind,email,details,created_at,updated_at)
      SELECT ?,?,?,?,?,? FROM auth_limits WHERE bucket=? AND attempts<=8`,id,kind,email,details,now,now,key).run();
    if(!saved.meta.changes)return json({error:'今天的申請次數已達上限，請明天再試。'},429);
    return json({id},201);
  }
  if(path!=='/api/admin/privacy-requests')return json({error:'不支援此操作。'},405);
  if(!user)return json({error:'請先登入。'},401);
  if(user.role!=='admin'||user.mustChangePassword)return json({error:'需要管理員權限。'},403);
  if(req.method==='GET'){
    const before=new URL(req.url).searchParams.get('before')||'';
    if(before&&!/^\d{1,15}$/.test(before))return json({error:'頁碼無效。'},400);
    await stmt(db,"DELETE FROM privacy_requests WHERE status='closed' AND updated_at<?",clock()-365*day).run();
    const {results}=await stmt(db,`SELECT rowid cursor,id,kind,email,details,status,created_at,updated_at FROM privacy_requests
      WHERE (?='' OR rowid<?) ORDER BY rowid DESC LIMIT 21`,before,Number(before)).all();
    return json({items:results.slice(0,20),next:results[20]?results[19].cursor:null});
  }
  if(req.method==='POST'){
    const data=await smallJSON(req);
    if(!states.includes(data?.status)||!Number.isSafeInteger(data?.updated_at)||!/^[-\da-f]{36}$/.test(data?.id??''))
      return json({error:'申請識別或狀態無效。'},400);
    const now=Math.max(clock(),data.updated_at+1);
    const saved=await stmt(db,'UPDATE privacy_requests SET status=?,updated_at=? WHERE id=? AND updated_at=?',
      data.status,now,data.id,data.updated_at).run();
    return saved.meta.changes?json({updated_at:now}):json({error:'申請已變更，請重新載入後再試。'},409);
  }
  return json({error:'不支援此操作。'},405);
}
