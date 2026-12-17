import { line,lineEnabled } from './line.mjs';
import { manage } from './teacher.mjs';
import { assets,demos,introVideos } from './generated.mjs';
import { accountAPI, json, resetEnabled, resolveSession } from './accounts.mjs';
import { mediaJobs } from './video-jobs.mjs';
import { chatAPI } from './conversations.mjs';
import { reportViewing,watchState } from './watch-progress.mjs';
import { visibleVideo,visibleVideosSQL } from './video-library.mjs';
import { canReadCourse, readCourse } from './courses.mjs';
import {countNotices,noticeAPI} from './notices.mjs';
import {dashboardAPI,dashboardUsers} from './dashboard.mjs';
import {assetAPI,shortView,shortWall} from './short-assets.mjs';
import {shortStudio} from './short-studio.mjs';
import {reportsAPI} from './reports.mjs';
import {youtubeURL} from './youtube.mjs';
import {processorAPI} from './video-processor.mjs';
import {healthAPI} from './service-health.mjs';
import {quizAPI,videoQuizStates} from './quizzes.mjs';
import {questionSharingAvailability,studentQuestionShares} from './question-feedback.mjs';
import {publishedLearningMap} from './learning-map.mjs';
import {classroomChapters} from '../shared/classroom-outline.js';
import {privacyAPI,privacyOperator} from './privacy.mjs';
const all=async (db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const bundledMedia=new Map([
  ...demos.map(course=>['/'+course.id+'.mp4','/'+course.id+'.mp4']),
  ...introVideos.flatMap(video=>[[video.url,video.url],[video.captions,video.url]])
]);
const publicPages=new Set(['/','/admin','/admin/','/privacy','/terms','/accessibility','/support']);
let seeded;
async function seed(db){
 const insert=(sql,...args)=>db.prepare(sql).bind(...args);
 const values=demos.flatMap(demo=>{
  const video=demo.id+'-video';
  return [insert('INSERT OR IGNORE INTO courses(id,title,description,teacher_id,published,public_demo) VALUES(?,?,?,?,1,1)',demo.id,demo.title,demo.description,'system'),
    insert('INSERT OR IGNORE INTO videos(id,course_id,title,url) VALUES(?,?,?,?)',video,demo.id,demo.videoTitle,'/'+demo.id+'.mp4'),
    ...demo.segments.map((s,i)=>insert('INSERT OR IGNORE INTO segments VALUES(?,?,?,?,?)',demo.id+'-'+i,video,s.start,s.end,s.text))];
 });
 const intro=introVideos.flatMap(video=>[
  insert(`INSERT INTO course_content_version
    SELECT id,1 FROM courses WHERE id=? AND public_demo=1 AND NOT EXISTS(SELECT 1 FROM videos WHERE id=?)
    ON CONFLICT(course_id) DO UPDATE SET revision=revision+1`,video.courseId,video.id),
  insert('INSERT OR IGNORE INTO videos(id,course_id,title,url) SELECT ?,id,?,? FROM courses WHERE id=? AND public_demo=1',
    video.id,video.title,video.url,video.courseId),
  ...video.segments.map((s,i)=>insert(`INSERT OR IGNORE INTO segments
    SELECT ?,id,?,?,? FROM videos WHERE id=? AND course_id=? AND url=?`,
  video.id+'-cue-'+i,s.start,s.end,s.text,video.id,video.courseId,video.url)),
 ]);
 await db.batch([...values,...intro]);
}
function serveAsset(path,request){
 const asset=assets[publicPages.has(path)?'/index.html':path]; if(!asset)return null;
 let data=asset.binary?Uint8Array.from(atob(asset.data),c=>c.charCodeAt(0)):asset.data;
 const headers={'Content-Type':asset.type,'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
 if(bundledMedia.has(path))headers['Cache-Control']='private, no-store';
 if(publicPages.has(path))headers['Content-Security-Policy']="frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";
 if(asset.type==='video/mp4'){
  headers['Accept-Ranges']='bytes';
  const range=request.headers.get('Range');
  if(range){const m=/^bytes=(\d+)-(\d*)$/.exec(range); const a=m?Number(m[1]):-1,b=m&&m[2]?Math.min(Number(m[2]),data.length-1):data.length-1;
   if(a<0||a>b)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.length}});
   headers['Content-Range']='bytes '+a+'-'+b+'/'+data.length;return new Response(data.slice(a,b+1),{status:206,headers});}
 }
 return new Response(request.method==='HEAD'?null:data,{headers});
}
async function authorizeAsset(req,db,path){
 const {user}=await resolveSession(req,db);
 if(!user)return json({error:'請先登入。'},401);
 if(user.mustChangePassword)return json({error:'請先變更密碼。'},403);
 if(!seeded)seeded=seed(db).catch(e=>{seeded=null;throw e});await seeded;
 const allowed=await first(db,`SELECT 1 FROM videos v JOIN course_video_scope m ON m.video_id=v.id
   JOIN courses c ON c.id=m.course_id WHERE v.url=? AND (
     (?='admin' OR ?='teacher' AND c.teacher_id=?) OR
     c.published=1 AND (c.public_demo=1 OR ?='student' AND EXISTS(
       SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.user_id=?))) LIMIT 1`,
   bundledMedia.get(path),user.role,user.role,user.id,user.role,user.id);
 return allowed?null:json({error:'沒有這支教材的存取權。'},403);
}

const cueTime=seconds=>{
 const millis=Math.max(0,Math.round(seconds*1000));
 const part=(value,size=2)=>String(value).padStart(size,'0');
 return part(Math.floor(millis/3600000))+':'+part(Math.floor(millis/60000)%60)+':'+
   part(Math.floor(millis/1000)%60)+'.'+part(millis%1000,3);
};

async function application(req,env,ctx){
 const url=new URL(req.url),p=url.pathname,db=env.DB;
 if(!p.startsWith('/api/')){
  if(bundledMedia.has(p)){
   const denial=await authorizeAsset(req,db,p);
   if(denial)return denial;
  }
  return serveAsset(p,req)||new Response('找不到頁面',{status:404});
 }
 if(!['GET','HEAD'].includes(req.method)&&req.headers.get('Origin')&&req.headers.get('Origin')!==url.origin)return json({error:'來源不符'},403);
 if(p.startsWith('/api/processor/'))return processorAPI(req,env,p);
 if(p==='/api/line-webhook')return line(req,env,null,p,ctx);
 const {session,user:identity}=await resolveSession(req,db);
 if(p==='/api/me')return json({user:identity,lineEnabled:!!identity&&!identity.mustChangePassword&&lineEnabled(env),
   privacyOperator:privacyOperator(env),resetEnabled:resetEnabled(env),unread:await countNotices(db,identity)});
 if(p==='/api/privacy-request'||p==='/api/admin/privacy-requests')return privacyAPI(req,db,identity,p);
 const account=await accountAPI(req,env,p,identity,session);
 if(account)return account;
 if(p==='/api/courses'&&req.method==='GET'){
  if(!seeded)seeded=seed(db).catch(e=>{seeded=null;throw e});await seeded;
  const user=identity?.mustChangePassword?null:identity;
  return json({courses:await all(db,`SELECT id,title,description,public_demo AS open_to_members FROM courses
    WHERE (public_demo=1 AND published=1) OR teacher_id=? OR ?='admin'
       OR (?='student' AND published=1 AND id IN (SELECT course_id FROM enrollments WHERE user_id=?))
    ORDER BY id='demo' DESC,title`,user?.id??'',user?.role??'',user?.role??'',user?.id??'')});
 }
 if(!identity)return json({code:'LOGIN_REQUIRED',error:'請先登入回課。'},401);
 if(identity?.mustChangePassword)return json({error:'請先在我的帳號變更初始密碼。'},403);
 if(p==='/api/notices')return noticeAPI(req,db,identity);
 if(p==='/api/dashboard')return dashboardAPI(req,env,identity);
 if(p==='/api/dashboard/health')return healthAPI(req,env,identity);
 if(p==='/api/dashboard/users')return dashboardUsers(req,env,identity);
 if(p==='/api/short-view')return shortView(req,env,identity);
 if(p==='/api/shorts'||p.startsWith('/api/shorts/'))return json(await shortWall(req,env,identity,p));
 if(p==='/api/short-studio')return shortStudio(req,env,identity);
 if(p.startsWith('/api/short-assets/'))return assetAPI(req,env,identity,p);
 if(p==='/api/reports'||p.startsWith('/api/reports/'))return reportsAPI(req,env,identity,p);
 const user=identity;
 if(p.startsWith('/api/line'))return line(req,env,user,p,ctx);
 if(p.startsWith('/api/manage/video-jobs/'))return mediaJobs(req,env,user,p);
 if(p.startsWith('/api/manage/'))return manage(req,env,user,p,ctx);
 if(!seeded)seeded=seed(db).catch(e=>{seeded=null;throw e});await seeded;
 const body=req.method==='POST'?await req.json():null;
 const course=String(body?.course_id||url.searchParams.get('course_id')||(p==='/api/course'?url.searchParams.get('id'):'')||'');
 if(!course||!await canReadCourse(db,await readCourse(db,course),user))return json({error:'這門課尚未開放，或你目前沒有修課資格。',code:'COURSE_ACCESS_DENIED',sources:[]},403);
 if(p==='/api/quiz'&&['GET','POST'].includes(req.method))return quizAPI(env,course,user,
   String(body?.video_id||url.searchParams.get('video_id')||''),body);
 if(p==='/api/question-sharing'&&['GET','POST'].includes(req.method))
  return json(await studentQuestionShares(env,user,course,body,url.searchParams));
 if(p==='/api/captions'&&req.method==='GET'){
  const video=await visibleVideo(db,course,url.searchParams.get('video')??'');
  if(!video)return json({error:'找不到可用的字幕。'},404);
  const cues=await all(db,'SELECT start,end,text FROM segments WHERE video_id=? ORDER BY start,end,id',video.id);
  const vtt=cues.filter(cue=>Number.isFinite(cue.start)&&cue.end>cue.start).map(cue=>
   cueTime(cue.start)+' --> '+cueTime(cue.end)+'\n'+cue.text.trim().replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replace(/\r?\n\s*\r?\n/g,'\n')).join('\n\n');
  return new Response('WEBVTT\n\n'+vtt+'\n',{headers:{'Content-Type':'text/vtt; charset=utf-8','Cache-Control':'private, no-store'}});
 }
 if(p==='/api/course'&&req.method==='GET'){
  const videos=(await all(db,visibleVideosSQL+' ORDER BY v.rowid',course)).map(video=>({...video,
    captions:'/api/captions?'+new URLSearchParams({course_id:course,video:video.id})}));
  const learningMap=await publishedLearningMap(db,course);
  const clips=user?.role==='student'?(await shortWall(req,env,user,'/api/shorts',course)).items:[];
  return json({course:await first(db,`SELECT c.id,c.title,c.description,c.public_demo AS open_to_members,u.name teacher_name
    FROM courses c LEFT JOIN users u ON u.id=c.teacher_id WHERE c.id=?`,course),videos,
    shorts:clips.map(clip=>({...clip,url:youtubeURL(clip.youtube_id)})),
    ...await watchState(db,user,course),quiz:await videoQuizStates(db,user,course),learningMap,
    chapters:classroomChapters(learningMap,videos),
    questionSharing:await questionSharingAvailability(db,course,user)});
 }
 if(p==='/api/progress'&&req.method==='POST')return json(await reportViewing(db,user?.role==='student'?user:null,course,body));
 if((p==='/api/conversations'&&['GET','POST'].includes(req.method))||(p==='/api/conversation'&&req.method==='GET')||(p==='/api/ask'&&req.method==='POST'))
  return json(await chatAPI(env,user,course,p,body,url.searchParams));
 return json({error:'找不到此操作'},404);
}
export default {async fetch(req,env,ctx){
 let response;
 try{response=await application(req,env,ctx);}catch(e){
  if(!e.status)console.error('EchoClass request failed',e.name);
  response=json({code:e.code||(e instanceof SyntaxError?'QUESTION_INVALID':'QA_SERVICE_FAILED'),error:e.status?e.message:e instanceof SyntaxError?'資料格式錯誤':'服務暫時無法完成操作'},e.status||(e instanceof SyntaxError?400:500));
 }
 const headers=new Headers(response.headers);
 headers.set('X-Content-Type-Options','nosniff');
 headers.set('Referrer-Policy','strict-origin-when-cross-origin');
 headers.set('X-Frame-Options','DENY');
 headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
 if(new URL(req.url).protocol==='https:')headers.set('Strict-Transport-Security','max-age=31536000');
 return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
}};

