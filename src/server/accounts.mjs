import {bootstrapHash} from './generated.mjs';

const TTL=15*60*1000;
const FIVE=5;
const demoAccounts={
  student:{id:'demo-student',email:'student',name:'展示學生',role:'student'},
  teacher:{id:'demo-teacher',email:'teacher',name:'展示教師',role:'teacher'},
  admin:{id:'demo-admin',email:'admin',name:'展示管理員',role:'admin'},
};
export const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const bytes=v=>new TextEncoder().encode(v);
const hex=v=>Array.from(new Uint8Array(v),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',bytes(s)));
const emailOf=value=>String(value||'').trim().toLowerCase();
const validEmail=email=>email.length<=200&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const validPassword=value=>typeof value==='string'&&value.length>=8&&value.length<=160;
const validName=name=>name.length>0&&name.length<=80;
const publicUser=({id,email,name,role,must_change_password})=>({id,email,name,role,mustChangePassword:Boolean(must_change_password)});
function equal(a,b){
  if(a.length!==b.length)return false;
  let diff=0;
  for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function passwordHash(password,salt){
  const key=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:bytes(salt)},key,256));
}
export async function credential(password){
  const salt=crypto.randomUUID();
  return salt+':'+await passwordHash(password,salt);
}
async function verify(password,row){
  const [salt,hash]=(row?.password||'none:'+('0'.repeat(64))).split(':');
  return equal(await passwordHash(password,salt),hash);
}
function cookie(req,sid,maxAge){
  return 'echo_session='+sid+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+maxAge+(new URL(req.url).protocol==='https:'?'; Secure':'');
}
async function signIn(req,db,user,previous){
  const sid=crypto.randomUUID(), age=user.demo?7200:604800;
  if(previous)await run(db,'DELETE FROM sessions WHERE id=?',previous);
  const session=db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await digest(sid),user.id,Date.now()+age*1000);
  if(user.demo)await session.run();
  else await db.batch([session,db.prepare("INSERT INTO activity_events(id,kind,user_id,user_name) VALUES(?,'login',?,?)").bind('login:'+crypto.randomUUID(),user.id,user.name)]);
  return json({ok:true,user},200,{'Set-Cookie':cookie(req,sid,age)});
}
export async function resolveSession(req,db){
  const token=/\becho_session=([a-f\d-]{36})(?:;|$)/.exec(req.headers.get('Cookie')||'')?.[1];
  if(!token)return {session:'',user:null};
  const session=await digest(token);
  const entry=await first(db,'SELECT user_id FROM sessions WHERE id=? AND expires>?',session,Date.now());
  if(!entry)return {session,user:null};
  const demo=Object.values(demoAccounts).find(account=>account.id===entry.user_id);
  if(demo)return {session,user:{...demo,demo:true}};
  const user=await first(db,'SELECT id,email,name,role,must_change_password FROM users WHERE id=? AND disabled=0',entry.user_id);
  return {session,user:user?publicUser(user):null};
}
const ip=req=>req.headers.get('cf-connecting-ip')||'local';
async function rate(db,bucket,now,ttl){
  return first(db,'INSERT INTO auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING attempts,expires',bucket,now+ttl,now,now);
}
function lockout(until){
  const retry=Math.max(1,Math.ceil((until-Date.now())/1000));
  return json({error:'登入失敗已達 5 次，請於 '+Math.ceil(retry/60)+' 分鐘後再試。',retryAfter:retry},429,{'Retry-After':String(retry)});
}
async function login(req,db,path,data,session){
  const email=emailOf(data.email),password=data.password,demo=Object.hasOwn(demoAccounts,email)?demoAccounts[email]:null;
  if((!validEmail(email)&&!demo)||typeof password!=='string'||!password.length||password.length>160)
    return json({error:'請輸入有效的 Email 或展示帳號及密碼。'},400);
  const selectedRole=path==='/api/admin/login'?'admin':data.role||'student';
  if(path!=='/api/admin/login'&&!['student','teacher'].includes(selectedRole))
    return json({error:'請從管理員專用入口登入。'},403);
  const bucket=await digest('login|'+email+(demo?'|'+ip(req):''));
  const now=Date.now(),state=await first(db,'SELECT attempts,expires FROM auth_limits WHERE bucket=?',bucket);
  if(state?.attempts>=FIVE&&state.expires>now)return lockout(state.expires);
  const row=demo||await first(db,'SELECT * FROM users WHERE email=?',email);
  const matched=demo?equal(password,'1234'):await verify(password,row);
  if(!matched||!row){
    const failure=await first(db,`INSERT INTO auth_limits VALUES(?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,
      expires=CASE WHEN expires<=? OR attempts=? THEN excluded.expires ELSE expires END
      RETURNING attempts,expires`,bucket,now+TTL,now,now,FIVE-1);
    if(failure.attempts>=FIVE)return lockout(failure.expires);
    return json({error:'帳號或密碼不符。還可嘗試 '+(FIVE-failure.attempts)+' 次。'},401);
  }
  await run(db,'DELETE FROM auth_limits WHERE bucket=?',bucket);
  if(row.disabled)return json({code:'ACCOUNT_DISABLED',error:'此帳號已停用。'},403);
  if(row.role!==selectedRole)return json({code:'LOGIN_ROLE_MISMATCH',error:'帳號身分與選擇的登入入口不符。'},403);
  if(!demo){
    const setup=await first(db,'SELECT digest FROM account_initial_codes WHERE user_id=?',row.id);
    if(setup)return activateAtLogin(req,db,row,data,session,setup.digest);
  }
  return signIn(req,db,demo?{...demo,demo:true}:publicUser(row),session);
}
async function activateAtLogin(req,db,user,data,session,codeHash){
  if(typeof data.activation!=='string'||!data.activation.trim())
    return json({code:'ACCOUNT_ACTIVATION_REQUIRED',error:'首次登入請輸入一次性啟用碼，並設定至少 8 碼的新密碼。'},403);
  const now=Date.now(),bucket=await digest('activate|'+user.id);
  const state=await first(db,'SELECT attempts,expires FROM auth_limits WHERE bucket=?',bucket);
  if(state?.attempts>=FIVE&&state.expires>now)return lockout(state.expires);
  if(data.activation.length>128||!equal(await digest(data.activation.trim()),codeHash)){
    const failure=await rate(db,bucket,now,TTL);
    if(failure.attempts>=FIVE)return lockout(failure.expires);
    return json({code:'ACCOUNT_ACTIVATION_INVALID',error:'啟用碼不符。'},403);
  }
  if(!validPassword(data.newPassword)||data.newPassword===data.password)
    return json({code:'ACCOUNT_ACTIVATION_PASSWORD',error:'請設定至少 8 碼且不同於初始密碼的新密碼。'},400);
  const password=await credential(data.newPassword);
  const [changed]=await db.batch([
    db.prepare(`UPDATE users SET password=?,must_change_password=0 WHERE id=? AND password=? AND disabled=0 AND role=?
      AND EXISTS(SELECT 1 FROM account_initial_codes WHERE user_id=? AND digest=?)`)
      .bind(password,user.id,user.password,user.role,user.id,codeHash),
    db.prepare('DELETE FROM account_initial_codes WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password=?)')
      .bind(user.id,user.id,password),
    db.prepare('DELETE FROM auth_limits WHERE bucket=?').bind(bucket)
  ]);
  if(!changed.meta.changes)return json({error:'帳號已更新，請重新登入。'},409);
  return signIn(req,db,publicUser({...user,must_change_password:0}),session);
}
async function register(req,env,path,data,session){
  const db=env.DB,email=emailOf(data.email),name=String(data.name||'').trim();
  const administrator=path==='/api/bootstrap';
  if(!validEmail(email)||!validPassword(data.password)||!validName(name))
    return json({error:'請輸入姓名、有效 Email 與 8 至 160 字元的密碼。'},400);
  const count=await rate(db,await digest(path+'|'+ip(req)),Date.now(),TTL);
  if(count.attempts>12)return json({error:'操作過於頻繁，請稍後再試。'},429);
  if(administrator&&!equal(await digest(String(data.token||'')),env.BOOTSTRAP_HASH||bootstrapHash))
    return json({error:'設定碼無效。'},403);
  const user={id:crypto.randomUUID(),email,name,role:administrator?'admin':'student'};
  const result=await run(db,"INSERT OR IGNORE INTO users(id,email,name,role,password) SELECT ?,?,?,?,? WHERE ?=0 OR NOT EXISTS(SELECT 1 FROM users WHERE role='admin')",user.id,email,name,user.role,await credential(data.password),administrator?1:0);
  if(!result.meta.changes)return json({error:'Email 已使用，或管理員已完成初始化。'},409);
  return signIn(req,db,user,session);
}
export const resetEnabled=env=>Boolean((env.RESEND_API_KEY&&env.RESET_MAIL_FROM)||typeof env.LOCAL_RESET_MAILER==='function');
async function sendCode(env,email,code){
  if(typeof env.LOCAL_RESET_MAILER==='function')return env.LOCAL_RESET_MAILER(email,code);
  const result=await fetch('https://api.resend.com/emails',{
    method:'POST',headers:{'Authorization':'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(10000),
    body:JSON.stringify({from:env.RESET_MAIL_FROM,to:[email],subject:'回課｜密碼重設驗證碼',text:'你的驗證碼為 '+code+'，10 分鐘內有效。'})
  });
  if(!result.ok)throw Error('Reset email delivery failed');
}
const codeDigest=(env,email,code)=>digest((env.BOOTSTRAP_HASH||bootstrapHash)+'|'+email+'|'+code);
async function reset(req,env,path,data){
  const db=env.DB,email=emailOf(data.email);
  if(!validEmail(email))return json({error:'請輸入有效 Email。'},400);
  if(!resetEnabled(env))return json({error:'網站尚未啟用驗證信寄送，請聯絡管理員。'},503);
  const now=Date.now();
  if(path==='/api/password/request'){
    const total=await rate(db,await digest('reset-ip|'+ip(req)),now,TTL);
    if(total.attempts>10)return json({error:'寄送請求過於頻繁，請稍後再試。'},429);
    const request=await rate(db,await digest('reset-mail|'+email),now,60000);
    const row=await first(db,'SELECT id FROM users WHERE email=? AND disabled=0',email);
    if(request.attempts===1&&row){
      const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
      const hash=await codeDigest(env,email,code);
      await run(db,'INSERT OR REPLACE INTO password_resets(user_id,digest,expires,failures) VALUES(?,?,?,0)',row.id,hash,now+600000);
      try{await sendCode(env,email,code);}
      catch{await run(db,'DELETE FROM password_resets WHERE user_id=? AND digest=?',row.id,hash);console.error('Password reset email delivery failed');}
    }
    return json({ok:true});
  }
  const password=data.password,code=String(data.code||'');
  if(!/^\d{6}$/.test(code)||!validPassword(password))return json({error:'請輸入六位數驗證碼與 8 至 160 字元的新密碼。'},400);
  const row=await first(db,'SELECT p.*,u.password FROM password_resets p JOIN users u ON u.id=p.user_id WHERE u.email=? AND u.disabled=0',email);
  if(!row||row.expires<=now||row.failures>=FIVE)return json({error:'驗證碼無效或已過期，請重新取得。'},400);
  if(!equal(await codeDigest(env,email,code),row.digest)){
    await run(db,'UPDATE password_resets SET failures=failures+1 WHERE user_id=? AND digest=? AND failures<5',row.user_id,row.digest);
    return json({error:'驗證碼錯誤或已失效。'},400);
  }
  const next=await credential(password);
  const results=await db.batch([
    db.prepare('UPDATE users SET password=?,must_change_password=0 WHERE id=? AND email=? AND password=? AND EXISTS(SELECT 1 FROM password_resets WHERE user_id=? AND digest=? AND expires>? AND failures<5)').bind(next,row.user_id,email,row.password,row.user_id,row.digest,Date.now()),
    db.prepare('DELETE FROM account_initial_codes WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password=?)').bind(row.user_id,row.user_id,next),
    db.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password=?)').bind(row.user_id,row.user_id,next),
    db.prepare('DELETE FROM password_resets WHERE user_id=? AND digest=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password=?)').bind(row.user_id,row.digest,row.user_id,next)
  ]);
  return results[0].meta.changes?json({ok:true}):json({error:'驗證碼已失效，請重新取得。'},400);
}
async function avatar(req,db,user){
  if(req.method==='GET'){
    const img=await first(db,'SELECT mime,image FROM account_avatars WHERE user_id=?',user.id);
    if(!img)return json({error:'尚未上傳頭像。'},404);
    return new Response(Uint8Array.from(atob(img.image),c=>c.charCodeAt(0)),{headers:{'Content-Type':img.mime,'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'}});
  }
  if(req.method!=='POST')return json({error:'不支援此方法。'},405);
  const mime=req.headers.get('Content-Type'),limit=1024*1024,size=Number(req.headers.get('Content-Length'));
  if(size>limit)return json({error:'頭像最大 1 MiB。'},413);
  if(!['image/png','image/jpeg','image/webp'].includes(mime))return json({error:'支援 PNG、JPEG 與 WebP。'},415);
  const buffer=new Uint8Array(await req.arrayBuffer());
  if(buffer.length>limit)return json({error:'頭像最大 1 MiB。'},413);
  const prefix=Array.from(buffer.slice(0,12));
  const matches=(seq,start=0)=>seq.every((value,index)=>prefix[start+index]===value);
  if(!(mime==='image/png'?matches([137,80,78,71,13,10,26,10]):mime==='image/jpeg'?matches([255,216,255]):matches([82,73,70,70])&&matches([87,69,66,80],8)))return json({error:'檔案內容與圖片格式不符。'},415);
  let image='';
  for(let i=0;i<buffer.length;i+=24576)image+=btoa(String.fromCharCode(...buffer.subarray(i,i+24576)));
  await run(db,'INSERT OR REPLACE INTO account_avatars VALUES(?,?,?)',user.id,mime,image);
  return json({ok:true});
}
export async function accountAPI(req,env,path,user,session){
  const db=env.DB;
  if(path==='/api/logout'&&req.method==='POST'){
    if(session)await run(db,'DELETE FROM sessions WHERE id=?',session);
    return json({ok:true},200,{'Set-Cookie':cookie(req,'',0)});
  }
  if(path==='/api/account'||path==='/api/account/avatar'){
    if(!user)return json({error:'請先登入。'},401);
    if(user.demo)return json({error:'展示帳號使用固定資料，請以正式帳號使用個人設定。'},403);
    if(path.endsWith('/avatar'))return avatar(req,db,user);
    if(req.method==='GET')return json({user,hasAvatar:!!await first(db,'SELECT 1 FROM account_avatars WHERE user_id=?',user.id)});
    if(req.method!=='POST')return json({error:'不支援此方法。'},405);
    const data=await req.json();
    const name=String(data.name||'').trim(),email=emailOf(data.email),changePassword=Boolean(data.newPassword);
    if(!validEmail(email)||!validName(name)||(changePassword&&!validPassword(data.newPassword)))
      return json({error:'請檢查姓名、Email 與新密碼格式。'},400);
    const row=await first(db,'SELECT * FROM users WHERE id=? AND disabled=0',user.id);
    if(!row)return json({error:'帳號已停用。'},403);
    if(row.must_change_password&&(!changePassword||data.newPassword===data.currentPassword))return json({error:'請將初始密碼改成不同的新密碼。'},400);
    const sensitive=email!==row.email||changePassword;
    if(sensitive){
      const attempts=await rate(db,await digest('profile|'+user.id),Date.now(),TTL);
      if(attempts.attempts>10)return json({error:'驗證次數已達上限，請稍後再試。'},429);
      if(typeof data.currentPassword!=='string'||data.currentPassword.length>160||!await verify(data.currentPassword,row))
        return json({error:'請輸入正確的目前密碼。'},403);
    }
    const next=changePassword?await credential(data.newPassword):row.password;
    const updated=await run(db,'UPDATE OR IGNORE users SET name=?,email=?,password=?,must_change_password=? WHERE id=? AND email=? AND password=? AND disabled=0',name,email,next,changePassword?0:row.must_change_password,user.id,row.email,row.password);
    if(!updated.meta.changes)return json({error:'Email 已使用或帳號資料已更新，請重新整理再試。'},409);
    if(sensitive)await db.batch([
      db.prepare('DELETE FROM password_resets WHERE user_id=?').bind(user.id),
      db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').bind(user.id,session)
    ]);
    return json({user:{...user,name,email,mustChangePassword:changePassword?false:!!row.must_change_password}});
  }
  if(['/api/login','/api/admin/login','/api/register','/api/bootstrap','/api/password/request','/api/password/confirm'].includes(path)){
    if(req.method!=='POST')return json({error:'不支援此方法。'},405);
    const data=await req.json();
    if(!data||typeof data!=='object')return json({error:'資料格式錯誤。'},400);
    if(path.endsWith('/login'))return login(req,db,path,data,session);
    if(path.startsWith('/api/password/'))return reset(req,env,path,data);
    return register(req,env,path,data,session);
  }
  return null;
}

