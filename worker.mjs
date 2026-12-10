import { answer,line } from './ai.mjs';
import { manage } from './teacher.mjs';
import { assets,demoSegments } from './generated.mjs';
import { accountAPI, json, resetEnabled, resolveSession } from './accounts.mjs';
import { mediaJobs } from './video-jobs.mjs';
import { canReadCourse, readCourse } from './courses.mjs';
const all=async (db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const demo={id:'demo',title:'資料庫入門：主鍵與外鍵',description:'從學生名單與選課紀錄，認識主鍵、外鍵與參照完整性。'};
let seeded;
async function seed(db){
 const insert=(sql,...args)=>db.prepare(sql).bind(...args);
 await db.batch([insert("INSERT OR IGNORE INTO courses VALUES(?,?,?,?,?)",'demo',demo.title,demo.description,'system',1),insert('INSERT OR IGNORE INTO videos(id,course_id,title,url) VALUES(?,?,?,?)','demo-video','demo','主鍵與外鍵','/demo.mp4'),...demoSegments.map((s,i)=>insert('INSERT OR IGNORE INTO segments VALUES(?,?,?,?,?)','demo-'+i,'demo-video',s.start,s.end,s.text))]);
}
function serveAsset(path,request){
 const asset=assets[path==='/'||path==='/admin'||path==='/admin/'?'/index.html':path]; if(!asset)return null;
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
async function application(req,env,ctx){
 const url=new URL(req.url),p=url.pathname,db=env.DB;
 if(!p.startsWith('/api/'))return serveAsset(p,req)||new Response('找不到頁面',{status:404});
 if(!['GET','HEAD'].includes(req.method)&&req.headers.get('Origin')&&req.headers.get('Origin')!==url.origin)return json({error:'來源不符'},403);
 const {session,user:identity}=await resolveSession(req,db);
 if(p==='/api/me')return json({user:identity,lineEnabled:!identity?.demo&&!identity?.mustChangePassword&&!!(env.LINE_CHANNEL_SECRET&&env.LINE_CHANNEL_ACCESS_TOKEN),resetEnabled:resetEnabled(env)});
 const account=await accountAPI(req,env,p,identity,session);
 if(account)return account;
 if(identity?.mustChangePassword)return json({error:'請先在我的帳號變更初始密碼。'},403);
 if(identity?.demo&&(p.startsWith('/api/manage/')||p.startsWith('/api/line')))return json({error:'展示帳號只能操作公開示範課。'},403);
 const user=identity?.demo?null:identity;
 if(p.startsWith('/api/line'))return line(req,env,user,p);
 if(p.startsWith('/api/manage/video-jobs/'))return mediaJobs(req,env,user,p);
 if(p.startsWith('/api/manage/'))return manage(req,env,user,p,ctx);
 if(!seeded)seeded=seed(db).catch(e=>{seeded=null;throw e});await seeded;
 if(p==='/api/courses')return json({courses:user?await all(db,"SELECT id,title,description FROM courses WHERE id='demo' OR teacher_id=? OR ?='admin' OR (?='student' AND published=1 AND id IN (SELECT course_id FROM enrollments WHERE user_id=?)) ORDER BY id='demo' DESC,title",user.id,user.role,user.role,user.id):[demo]});
 const body=req.method==='POST'?await req.json():{};
 let course=String(body.course_id||url.searchParams.get('id')||'');
 if(p==='/api/progress')course=(await first(db,'SELECT course_id FROM videos WHERE id=?',body.video_id||''))?.course_id;
 if(!course||!await canReadCourse(db,await readCourse(db,course),user))return json({error:'請先登入並確認修課資格'},403);
 if(p==='/api/course'){
  const history=user?await all(db,'SELECT question,answer,sources FROM (SELECT rowid,question,answer,sources FROM questions WHERE user_id=? AND course_id=? ORDER BY rowid DESC LIMIT 30) ORDER BY rowid',user.id,course):[];
  return json({course:await first(db,'SELECT id,title,description FROM courses WHERE id=?',course),videos:await all(db,"SELECT v.id,v.title,v.url FROM videos v LEFT JOIN video_jobs j ON j.id=v.id WHERE v.course_id=? AND (j.id IS NULL OR j.status='completed')",course),history:history.map(h=>({...h,sources:JSON.parse(h.sources||'[]')})),shorts:await all(db,"SELECT title,url FROM shorts WHERE course_id=? AND status='published'",course),progress:user?(await all(db,'SELECT p.video_id FROM progress p JOIN videos v ON v.id=p.video_id WHERE p.user_id=? AND v.course_id=?',user.id,course)).map(r=>r.video_id):[]});
 }
 if(p==='/api/progress'&&req.method==='POST'){if(user)await run(db,'INSERT OR IGNORE INTO progress VALUES(?,?)',user.id,body.video_id);return json({ok:true})}
 if(p==='/api/ask'&&req.method==='POST'){
  const q=String(body.question||'').trim();if(!q||q.length>200)return json({error:'請輸入 1 至 200 字的問題'},400);
  let history=[];
  if(user){const count=await first(db,"SELECT count(*) n FROM questions WHERE user_id=? AND created_at>=datetime('now','+8 hours','start of day','-8 hours')",user.id);
   if(count.n>=Number(env.DAILY_QUESTION_LIMIT||5))return json({error:'今天的提問額度已用完'},429);
   history=(await all(db,'SELECT question,answer FROM questions WHERE user_id=? AND course_id=? ORDER BY rowid DESC LIMIT 3',user.id,course)).reverse();}
  const result=await answer(user?env:{...env,GEMINI_API_KEY:''},course,q,history);
  if(!await canReadCourse(db,await readCourse(db,course),user))return json({error:'課程存取權已變更。'},403);
  if(user)await run(db,'INSERT INTO questions(id,user_id,course_id,question,answer,sources) VALUES(?,?,?,?,?,?)',crypto.randomUUID(),user.id,course,q,result.answer,JSON.stringify(result.sources));
  return json(result);
 }
 return json({error:'找不到此操作'},404);
}
export default {async fetch(req,env,ctx){try{return await application(req,env,ctx)}catch(e){console.error('EchoClass request:',e.message);return json({error:e instanceof SyntaxError?'資料格式錯誤':'服務暫時無法完成操作'},e instanceof SyntaxError?400:500)}}};

