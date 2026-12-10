import { answer,line } from './ai.mjs';
import { manage } from './teacher.mjs';
import { assets,demoSegments,bootstrapHash } from './generated.mjs';
const json=(v,status=200,headers={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store',...headers}});
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
async function passwordHash(password,salt){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:new TextEncoder().encode(salt)},key,256));
}
const all=async (db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const demo={id:'demo',title:'資料庫入門：主鍵與外鍵',description:'從學生名單與選課紀錄，認識主鍵、外鍵與參照完整性。'};
let seeded;
async function seed(db){
 const insert=(sql,...args)=>db.prepare(sql).bind(...args);
 await db.batch([insert("INSERT OR IGNORE INTO courses VALUES(?,?,?,?,?)",'demo',demo.title,demo.description,'system',1),insert('INSERT OR IGNORE INTO videos VALUES(?,?,?,?)','demo-video','demo','主鍵與外鍵','/demo.mp4'),...demoSegments.map((s,i)=>insert('INSERT OR IGNORE INTO segments VALUES(?,?,?,?,?)','demo-'+i,'demo-video',s.start,s.end,s.text))]);
}
async function canRead(db,id,user){
 if(id==='demo')return true;
 if(!user)return false;
 return !!await first(db,'SELECT id FROM courses WHERE id=? AND (?=\'admin\' OR teacher_id=? OR (published=1 AND EXISTS(SELECT 1 FROM enrollments WHERE course_id=courses.id AND user_id=?)))',id,user.role,user.id,user.id);
}
function serveAsset(path,request){
 const asset=assets[path==='/'?'/index.html':path]; if(!asset)return null;
 let data=asset.binary?Uint8Array.from(atob(asset.data),c=>c.charCodeAt(0)):asset.data;
 const headers={'Content-Type':asset.type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
 if(asset.type==='video/mp4'){
  headers['Accept-Ranges']='bytes';
  const range=request.headers.get('Range');
  if(range){const m=/^bytes=(\d+)-(\d*)$/.exec(range); const a=m?Number(m[1]):-1,b=m&&m[2]?Math.min(Number(m[2]),data.length-1):data.length-1;
   if(a<0||a>b)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.length}});
   headers['Content-Range']='bytes '+a+'-'+b+'/'+data.length;return new Response(data.slice(a,b+1),{status:206,headers});}
 }
 return new Response(request.method==='HEAD'?null:data,{headers});
}
async function application(req,env){
 const url=new URL(req.url),p=url.pathname,db=env.DB;
 if(!p.startsWith('/api/'))return serveAsset(p,req)||new Response('找不到頁面',{status:404});
 if(req.method==='POST'&&req.headers.get('Origin')&&req.headers.get('Origin')!==url.origin)return json({error:'來源不符'},403);
 if(!seeded)seeded=seed(db).catch(e=>{seeded=null;throw e});await seeded;
 const cookie=/\becho_session=([a-f\d-]+)/.exec(req.headers.get('Cookie')||'')?.[1];
 const session=cookie?await digest(cookie):'';
 const user=session?await first(db,'SELECT u.id,u.email,u.name,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires>? AND u.disabled=0',session,Date.now()):null;
 if(p==='/api/me')return json({user,lineEnabled:!!(env.LINE_CHANNEL_SECRET&&env.LINE_CHANNEL_ACCESS_TOKEN)});
 if(p.startsWith('/api/line'))return line(req,env,user,p);
 if(p.startsWith('/api/manage/'))return manage(req,env,user,p);
 if(['/api/login','/api/register','/api/bootstrap'].includes(p)&&req.method==='POST'){
  const {email:raw,password,name,token}=await req.json();
  const email=String(raw||'').trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email)||email.length>200||typeof password!=='string'||password.length<8||password.length>160)return json({error:'請輸入 Email 與 8 至 160 字元密碼'},400);
  const bucket=await digest((req.headers.get('cf-connecting-ip')||'local')+'|'+email),now=Date.now();
  const rate=await first(db,'INSERT INTO auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN expires<? THEN 1 ELSE attempts+1 END, expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING attempts',bucket,now+900000,now,now);
  if(rate.attempts>15)return json({error:'嘗試過於頻繁，請稍後再試'},429);
  let id;
  if(p==='/api/login'){
   const row=await first(db,'SELECT * FROM users WHERE email=? AND disabled=0',email);
   const [salt,hash]=(row?.password||'none:none').split(':');
   if(await passwordHash(password,salt)!==hash||!row)return json({error:'帳號或密碼錯誤'},401);
   id=row.id;
  }else{
   const admin=p==='/api/bootstrap';
   if(admin&&(await digest(String(token||''))!==(env.BOOTSTRAP_HASH||bootstrapHash)))return json({error:'設定碼無效'},403);
   if(!String(name||'').trim()||String(name).length>80)return json({error:'請填寫名稱（最多 80 字）'},400);
   const salt=crypto.randomUUID();id=crypto.randomUUID();
   const result=await run(db,"INSERT OR IGNORE INTO users(id,email,name,role,password) SELECT ?,?,?,?,? WHERE ?=0 OR NOT EXISTS(SELECT 1 FROM users WHERE role='admin')",id,email,String(name).trim(),admin?'admin':'student',salt+':'+await passwordHash(password,salt),admin?1:0);
   if(!result.meta.changes)return json({error:'帳號已存在或管理員已完成設定'},409);
  }
  const sid=crypto.randomUUID();await run(db,'INSERT INTO sessions VALUES(?,?,?)',await digest(sid),id,Date.now()+604800000);
  return json({ok:true,user:await first(db,'SELECT id,email,name,role FROM users WHERE id=?',id)},200,{'Set-Cookie':'echo_session='+sid+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800'+(url.protocol==='https:'?'; Secure':'')});
 }
 if(p==='/api/logout'&&req.method==='POST'){await run(db,'DELETE FROM sessions WHERE id=?',session);return json({ok:true},200,{'Set-Cookie':'echo_session=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax'})}
 if(p==='/api/courses')return json({courses:user?await all(db,"SELECT id,title,description FROM courses WHERE id='demo' OR teacher_id=? OR ?='admin' OR (published=1 AND id IN (SELECT course_id FROM enrollments WHERE user_id=?)) ORDER BY id='demo' DESC,title",user.id,user.role,user.id):[demo]});
 const body=req.method==='POST'?await req.json():{};
 let course=String(body.course_id||url.searchParams.get('id')||'');
 if(p==='/api/progress')course=(await first(db,'SELECT course_id FROM videos WHERE id=?',body.video_id||''))?.course_id;
 if(!course||!await canRead(db,course,user))return json({error:'請先登入並確認修課資格'},403);
 if(p==='/api/course'){
  const history=user?await all(db,'SELECT question,answer,sources FROM (SELECT rowid,question,answer,sources FROM questions WHERE user_id=? AND course_id=? ORDER BY rowid DESC LIMIT 30) ORDER BY rowid',user.id,course):[];
  return json({course:await first(db,'SELECT id,title,description FROM courses WHERE id=?',course),videos:await all(db,'SELECT id,title,url FROM videos WHERE course_id=?',course),history:history.map(h=>({...h,sources:JSON.parse(h.sources||'[]')})),shorts:await all(db,"SELECT title,url FROM shorts WHERE course_id=? AND status='published'",course),progress:user?(await all(db,'SELECT p.video_id FROM progress p JOIN videos v ON v.id=p.video_id WHERE p.user_id=? AND v.course_id=?',user.id,course)).map(r=>r.video_id):[]});
 }
 if(p==='/api/progress'&&req.method==='POST'){if(user)await run(db,'INSERT OR IGNORE INTO progress VALUES(?,?)',user.id,body.video_id);return json({ok:true})}
 if(p==='/api/ask'&&req.method==='POST'){
  const q=String(body.question||'').trim();if(!q||q.length>200)return json({error:'請輸入 1 至 200 字的問題'},400);
  let history=[];
  if(user){const count=await first(db,"SELECT count(*) n FROM questions WHERE user_id=? AND created_at>=datetime('now','+8 hours','start of day','-8 hours')",user.id);
   if(count.n>=Number(env.DAILY_QUESTION_LIMIT||5))return json({error:'今天的提問額度已用完'},429);
   history=(await all(db,'SELECT question,answer FROM questions WHERE user_id=? AND course_id=? ORDER BY rowid DESC LIMIT 3',user.id,course)).reverse();}
  const result=await answer(user?env:{...env,GEMINI_API_KEY:''},course,q,history);
  if(user)await run(db,'INSERT INTO questions(id,user_id,course_id,question,answer,sources) VALUES(?,?,?,?,?,?)',crypto.randomUUID(),user.id,course,q,result.answer,JSON.stringify(result.sources));
  return json(result);
 }
 return json({error:'找不到此操作'},404);
}
export default {async fetch(req,env){try{return await application(req,env)}catch(e){console.error('EchoClass request:',e.message);return json({error:e instanceof SyntaxError?'資料格式錯誤':'服務暫時無法完成操作'},e instanceof SyntaxError?400:500)}}};

