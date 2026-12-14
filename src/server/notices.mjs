import {json} from './accounts.mjs';

const visible=`FROM platform_announcements a
  JOIN users u ON u.id=? AND u.disabled=0
  LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.user_id=u.id
  LEFT JOIN courses c ON c.id=a.course_id
  WHERE (
    a.audience='students' AND u.role='student' AND EXISTS(
      SELECT 1 FROM announcement_recipients ar WHERE ar.announcement_id=a.id AND ar.user_id=u.id)
    OR a.audience='individual' AND a.course_id IS NOT NULL AND a.target_id IS NOT NULL
      AND EXISTS(SELECT 1 FROM shorts s WHERE s.id=a.target_id AND s.course_id=c.id AND COALESCE(s.owner_id,c.teacher_id)=u.id)
      AND (u.role='admin' OR (u.role='teacher' AND c.teacher_id=u.id))
    OR a.audience='legacy' AND (
      a.course_id IS NULL OR u.role='admin' OR u.role='teacher' AND c.teacher_id=u.id
      OR u.role='student' AND c.published=1 AND EXISTS(
        SELECT 1 FROM enrollments en WHERE en.user_id=u.id AND en.course_id=c.id)
    )
  )`;
const unread=(db,user)=>db.prepare('SELECT count(*) AS unread '+visible+' AND r.read_at IS NULL').bind(user.id).first();

export async function countNotices(db,user){
  return !user||user.demo||user.mustChangePassword?0:(await unread(db,user)).unread;
}

export async function noticeAPI(req,db,user){
  if(!user)return json({error:'請先登入。'},401);
  if(user.demo)return req.method==='GET'?json({items:[],unread:0,next:null}):json({error:'展示帳號沒有個人通知。'},403);
  if(req.method==='GET'){
    const before=new URL(req.url).searchParams.get('before')??'';
    if(before&&!/^\d{1,15}$/.test(before))return json({error:'通知頁碼無效。'},400);
    const [{results},status]=await Promise.all([
      db.prepare(`SELECT a.rowid cursor,a.id,a.title,a.body,a.created_at,a.course_id,a.audience,a.urgent,a.target_id,
        r.read_at ${visible} AND (?='' OR a.rowid<?) ORDER BY a.rowid DESC LIMIT 21`).bind(user.id,before,Number(before)).all(),
      unread(db,user)
    ]);
    return json({items:results.slice(0,20),unread:status.unread,next:results.length>20?results[19].cursor:null});
  }
  if(req.method!=='POST')return json({error:'不支援此操作。'},405);
  const data=await req.json();
  if(data?.action==='publish'){
    if(user.role!=='admin')return json({error:'需要管理員權限。'},403);
    const title=String(data.title??'').trim(), body=String(data.body??'').trim();
    if(!title||title.length>100||!body||body.length>2000)return json({error:'請填寫公告標題（最多 100 字）與內容（最多 2,000 字）。'},400);
    const id=crypto.randomUUID();
    await db.prepare("INSERT INTO platform_announcements(id,title,body,audience,urgent) VALUES(?,?,?,'students',?)").bind(id,title,body,data.urgent===true?1:0).run();
    const {count}=await db.prepare('SELECT count(*) count FROM announcement_recipients WHERE announcement_id=?').bind(id).first();
    return json({id,recipients:count},201);
  }
  if(data?.action!=='read'&&data?.action!=='read-all')return json({error:'通知操作無效。'},400);
  const one=data.action==='read';
  if(one&&(typeof data.id!=='string'||!data.id||data.id.length>200))return json({error:'通知編號無效。'},400);
  const args=one?[user.id,data.id]:[user.id];
  await db.prepare(`INSERT OR IGNORE INTO announcement_reads(announcement_id,user_id) SELECT a.id,u.id ${visible}
    AND r.read_at IS NULL ${one?'AND a.id=?':''}`).bind(...args).run();
  return json(await unread(db,user));
}
