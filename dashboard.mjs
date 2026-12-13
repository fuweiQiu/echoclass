import {json,resetEnabled} from './accounts.mjs';
import {limits} from './quota.mjs';
import {youtubeEnabled} from './youtube.mjs';

const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const courseOwner="teacher_id=? AND teacher_id<>'system'";
const usable="(j.id IS NULL OR j.status='completed')";
const studentCourses=`WITH quizzes AS (
  SELECT course_id,video_id,MAX(passed) passed FROM video_quiz_attempts WHERE user_id=? AND state='graded'
  GROUP BY course_id,video_id
) SELECT c.id,c.title,
  count(DISTINCT CASE WHEN ${usable} THEN m.video_id END) videos,
  count(DISTINCT CASE WHEN ${usable} AND p.video_id IS NOT NULL THEN m.video_id END) completed,
  count(DISTINCT CASE WHEN ${usable} AND q.passed=1 THEN m.video_id END) quizzes_passed,
  count(DISTINCT CASE WHEN ${usable} AND q.passed=0 THEN m.video_id END) quizzes_failed
  FROM courses c
  LEFT JOIN enrollments en ON en.course_id=c.id AND en.user_id=?
  LEFT JOIN course_video_scope m ON m.course_id=c.id
  LEFT JOIN video_jobs j ON j.id=m.video_id
  LEFT JOIN progress p ON p.user_id=? AND p.video_id=m.video_id
  LEFT JOIN quizzes q ON q.course_id=c.id AND q.video_id=m.video_id
  WHERE c.published=1 AND (en.user_id IS NOT NULL OR (c.teacher_id='system' AND
    (p.video_id IS NOT NULL OR q.passed IS NOT NULL))) GROUP BY c.id,c.title ORDER BY c.title`;
const studentQuestionScope=`FROM questions q JOIN courses c ON c.id=q.course_id
  WHERE q.user_id=? AND (c.teacher_id='system' OR (c.published=1 AND EXISTS(
    SELECT 1 FROM enrollments en WHERE en.course_id=c.id AND en.user_id=q.user_id)))`;

async function studentDashboard(db,user){
  const [courses,stats,recent,resume]=await Promise.all([
    rows(db,studentCourses,user.id,user.id,user.id),
    first(db,`SELECT count(*) questions,
      count(CASE WHEN q.created_at>=datetime('now','+8 hours','start of day','weekday 0','-6 days','-8 hours') THEN 1 END) week,
      count(CASE WHEN json_array_length(q.sources)>0 THEN 1 END) answered ${studentQuestionScope}`,user.id),
    rows(db,`SELECT q.question,q.created_at,c.id course_id,c.title course_title,
      CASE WHEN json_array_length(q.sources)>0 THEN 1 ELSE 0 END answered ${studentQuestionScope}
      ORDER BY q.created_at DESC,q.rowid DESC LIMIT 8`,user.id),
    first(db,`SELECT c.id course_id,c.title course_title,v.id video_id,v.title,w.position
      FROM enrollments en JOIN courses c ON c.id=en.course_id JOIN course_video_scope m ON m.course_id=c.id
      JOIN videos v ON v.id=m.video_id JOIN video_watch w ON w.video_id=v.id AND w.user_id=en.user_id
      LEFT JOIN progress p ON p.user_id=en.user_id AND p.video_id=v.id LEFT JOIN video_jobs j ON j.id=v.id
      WHERE en.user_id=? AND c.published=1 AND ${usable} AND p.video_id IS NULL AND w.position>=1
      ORDER BY w.updated_at DESC,c.title LIMIT 1`,user.id)
  ]);
  return {role:user.role,stats,courses,recent,resume};
}

async function teacherDashboard(db,user){
  const scope=`WITH owned AS (SELECT id,title FROM courses WHERE ${courseOwner}),
    media AS (SELECT DISTINCT m.video_id FROM course_video_scope m JOIN owned o ON o.id=m.course_id)`;
  const [stats,uploads,references]=await Promise.all([
    first(db,`${scope} SELECT (SELECT count(*) FROM owned) courses,(SELECT count(*) FROM media) videos,
      (SELECT count(*) FROM segments s JOIN media m ON m.video_id=s.video_id) segments,
      (SELECT count(*) FROM questions q JOIN owned o ON o.id=q.course_id JOIN users u ON u.id=q.user_id AND u.role='student') questions`,user.id),
    rows(db,`${scope} SELECT id,title,course_id,course_title,status,added FROM (
        SELECT j.id,j.title,o.id course_id,o.title course_title,j.status,datetime(j.updated_at/1000,'unixepoch') added
        FROM video_jobs j JOIN owned o ON o.id=j.course_id
        UNION ALL
        SELECT v.id,v.title,o.id,o.title,CASE WHEN EXISTS(SELECT 1 FROM segments s WHERE s.video_id=v.id) THEN 'completed' ELSE 'no_index' END,NULL
        FROM videos v JOIN owned o ON o.id=v.course_id WHERE NOT EXISTS(SELECT 1 FROM video_jobs j WHERE j.id=v.id)
      ) ORDER BY added DESC,title LIMIT 8`,user.id),
    rows(db,`${scope} SELECT v.id,v.title,min(o.id) course_id,count(*) citations
      FROM questions q JOIN owned o ON o.id=q.course_id JOIN users u ON u.id=q.user_id AND u.role='student'
      JOIN json_each(q.sources) src JOIN videos v ON v.id=json_extract(src.value,'$.video_id')
      JOIN course_video_scope m ON m.course_id=o.id AND m.video_id=v.id
      GROUP BY v.id,v.title ORDER BY citations DESC,v.title LIMIT 8`,user.id)
  ]);
  return {role:user.role,stats,uploads,references};
}

const thisMonth="datetime('now','+8 hours','start of month','-8 hours')";
async function adminDashboard(env,user){
  const db=env.DB;
  const [stats,users,usage,events,jobs,line]=await Promise.all([
    first(db,`SELECT (SELECT count(*) FROM courses) courses,(SELECT count(*) FROM videos) videos,
      (SELECT count(*) FROM segments) segments,(SELECT count(*) FROM activity_history WHERE kind='question') questions`),
    rows(db,'SELECT role,count(*) total,count(CASE WHEN disabled=0 THEN 1 END) active FROM users GROUP BY role'),
    rows(db,`SELECT kind,count(*) total FROM activity_history WHERE created_at>=${thisMonth} GROUP BY kind`),
    rows(db,'SELECT kind,user_name,course_title,created_at FROM activity_history ORDER BY created_at DESC,id DESC LIMIT 40'),
    first(db,`SELECT count(CASE WHEN status='queued' THEN 1 END) queued,
      count(CASE WHEN status='processing' THEN 1 END) processing,count(CASE WHEN status='failed' THEN 1 END) failed
      FROM video_jobs`),
    first(db,`SELECT count(*) linked FROM line_links l JOIN users u ON u.id=l.user_id WHERE u.role='student' AND u.disabled=0`)
  ]);
  const services=[
    {name:'資料庫',status:'連線正常'},
    {name:'AI 問答',status:env.GEMINI_API_KEY?'已設定 Gemini':'使用教材原文檢索'},
    {name:'LINE 助教',status:env.LINE_CHANNEL_SECRET&&env.LINE_CHANNEL_ACCESS_TOKEN?'已設定憑證':'尚未設定'},
    {name:'語音轉文字',status:`排隊 ${jobs.queued} · 處理 ${jobs.processing} · 失敗 ${jobs.failed}`},
    {name:'YouTube 自動上傳',status:youtubeEnabled(env)?'已設定 OAuth':'尚未設定'},
    {name:'密碼重設郵件',status:resetEnabled(env)?'已設定寄信':'尚未設定'}
  ];
  return {role:user.role,stats,users,usage,events,services,lineLinked:line.linked};
}

export async function dashboardAPI(req,env,user,demos){
  if(!user)return json({error:'請先登入。'},401);
  if(req.method!=='GET')return json({error:'不支援此操作。'},405);
  if(user.demo){
    const courses=demos.map(c=>({id:c.id,title:c.title,videos:1,completed:0}));
    const sampleStats={courses:courses.length,videos:courses.length,segments:demos.reduce((n,c)=>n+c.segments.length,0),questions:0};
    if(user.role==='teacher')return json({role:user.role,demo:true,stats:sampleStats,references:[],
      uploads:demos.map(c=>({id:c.id+'-video',title:c.videoTitle,course_title:c.title,course_id:c.id,status:'completed'}))});
    return json(user.role==='admin'?
      {role:user.role,demo:true,stats:sampleStats,users:[],usage:[],events:[],services:[],lineLinked:0}:
      {role:user.role,demo:true,stats:{week:0,questions:0,answered:0},courses,recent:[]});
  }
  if(user.role==='student')return json(await studentDashboard(env.DB,user));
  if(user.role==='teacher')return json(await teacherDashboard(env.DB,user));
  if(user.role==='admin')return json(await adminDashboard(env,user));
  return json({error:'身分無效。'},403);
}

export async function dashboardUsers(req,env,user){
  if(user?.role!=='admin'||user.demo)return json({error:'需要正式管理員權限。'},403);
  const db=env.DB;
  if(req.method==='GET'){
    const params=new URL(req.url).searchParams,before=params.get('before')??'',search=(params.get('q')??'').trim().slice(0,100);
    if(before&&!/^\d{1,15}$/.test(before))return json({error:'使用者頁碼無效。'},400);
    const items=await rows(db,`SELECT u.rowid cursor,u.id,u.name,u.email,u.role,u.disabled,u.created_at,u.daily_question_limit,
      (SELECT count(*) FROM enrollments e WHERE e.user_id=u.id) enrollments,
      (SELECT count(*) FROM activity_history a WHERE a.user_id=u.id AND a.kind='question') questions
      FROM users u WHERE (?='' OR instr(lower(u.name),lower(?))>0 OR instr(lower(u.email),lower(?))>0)
      AND (?='' OR u.rowid<?) ORDER BY u.rowid DESC LIMIT 26`,search,search,search,before,Number(before));
    return json({items:items.slice(0,25),next:items.length>25?items[24].cursor:null,defaultDaily:limits(env).daily});
  }
  if(req.method!=='POST')return json({error:'不支援此操作。'},405);
  const data=await req.json(), name=String(data?.name??'').trim(),role=data?.role,disabled=data?.disabled,limit=data?.daily_question_limit;
  if(typeof data?.id!=='string'||!name||name.length>80||!['student','teacher','admin'].includes(role)||typeof disabled!=='boolean'||
    limit!==null&&(!Number.isSafeInteger(limit)||limit<0||limit>10000))return json({error:'使用者資料格式無效。'},400);
  if(data.id===user.id&&(role!=='admin'||disabled))return json({error:'請保留目前登入帳號的管理權限。'},409);
  const target=await first(db,'SELECT * FROM users WHERE id=?',data.id);
  if(!target)return json({error:'找不到帳號。'},404);
  const update=await db.prepare(`UPDATE users SET name=?,role=?,disabled=?,daily_question_limit=? WHERE id=?
    AND (?<>'student' OR NOT EXISTS(SELECT 1 FROM courses WHERE teacher_id=users.id))
    AND (role<>'admin' OR disabled=1 OR ?='admin' AND ?=0 OR EXISTS(
      SELECT 1 FROM users other WHERE other.id<>users.id AND other.role='admin' AND other.disabled=0))`)
    .bind(name,role,Number(disabled),role==='student'?limit:null,target.id,role,role,Number(disabled)).run();
  return update.meta.changes?json({ok:true}):json({error:'請先移轉授課課程，並保留至少一位啟用中的管理員。'},409);
}
