import {canManageCourse,readCourse,cleanupCourseMedia} from './courses.mjs';
import {hideOwnedVideo} from './youtube.mjs';
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};

export async function courseRevision(db,id){
 return (await first(db,'SELECT revision FROM course_content_version WHERE course_id=?',id))?.revision||0;
}
export function contentChange(db,videoId,condition='1=1',args=[]){
 const scope='SELECT course_id FROM course_video_scope WHERE video_id=?';
 return [
  db.prepare('INSERT INTO course_content_version SELECT course_id,1 FROM ('+scope+') WHERE '+condition+' ON CONFLICT(course_id) DO UPDATE SET revision=revision+1').bind(videoId,...args),
  db.prepare('DELETE FROM faq_cache WHERE course_id IN ('+scope+') AND '+condition).bind(videoId,...args)
 ];
}
export const visibleVideosSQL=`SELECT v.id,v.title,v.url FROM course_video_scope cv JOIN videos v ON v.id=cv.video_id
 LEFT JOIN video_jobs j ON j.id=v.id WHERE cv.course_id=? AND (j.id IS NULL OR j.status='completed')`;
export function visibleVideo(db,course,id){
 return first(db,visibleVideosSQL+' AND v.id=?',course,id);
}
export async function cleanupDeletedVideo(env,course){
 await cleanupCourseMedia(env,course);
 try {
  const queue=await all(env.DB,'SELECT youtube_id FROM youtube_privacy_cleanup WHERE course_id=?',course);
  for(const item of queue){
   try{
    await hideOwnedVideo(env,item.youtube_id);
    await env.DB.prepare('DELETE FROM youtube_privacy_cleanup WHERE youtube_id=?').bind(item.youtube_id).run();
   }catch{console.error('YouTube privacy update pending.');}
  }
 }catch{console.error('YouTube cleanup queue unavailable.');}
}
export function mountChoices(db,user,course){
 return all(db,`SELECT v.id,v.title,c.title course_title
   FROM videos v JOIN courses c ON c.id=v.course_id LEFT JOIN video_jobs j ON j.id=v.id
   WHERE c.id<>? AND c.teacher_id<>'system' AND (?='admin' OR c.teacher_id=?)
   AND (j.id IS NULL OR j.status='completed')
   AND NOT EXISTS(SELECT 1 FROM video_mounts m WHERE m.course_id=? AND m.video_id=v.id)
   ORDER BY c.title,v.title`,course.id,user.role,user.id,course.id);
}
export async function manageLibrary(env,user,course,action,data,ctx){
 const db=env.DB,id=String(data.video_id||'');
 if(action==='detach-video'){
  const result=await db.prepare(`DELETE FROM video_mounts WHERE course_id=? AND video_id=? AND EXISTS(
    SELECT 1 FROM courses WHERE id=? AND (?='admin' OR teacher_id=?))`).bind(course.id,id,course.id,user.role,user.id).run();
  if(!result.meta.changes)fail(404,'找不到可解除的掛載影片。');
  return {ok:true};
 }
 const video=await first(db,'SELECT * FROM videos WHERE id=?',id);
 if(!video)fail(404,'找不到影片。');
 if(action==='mount-video'){
  if(course.id===video.course_id||!canManageCourse(await readCourse(db,video.course_id),user))
    fail(403,'只能掛載其他可管理課程的影片。');
  const result=await db.prepare(`INSERT OR IGNORE INTO video_mounts(course_id,video_id)
    SELECT dc.id,v.id FROM videos v JOIN courses sc ON sc.id=v.course_id JOIN courses dc ON dc.id=?
    LEFT JOIN video_jobs j ON j.id=v.id
    WHERE v.id=? AND sc.teacher_id<>'system' AND (?='admin' OR (sc.teacher_id=? AND dc.teacher_id=?))
    AND (j.id IS NULL OR j.status='completed')
    AND NOT EXISTS(SELECT 1 FROM course_video_scope x JOIN videos existing ON existing.id=x.video_id
      WHERE x.course_id=dc.id AND (existing.id=v.id OR (v.youtube_id IS NOT NULL AND existing.youtube_id=v.youtube_id)))`).bind(course.id,id,user.role,user.id,user.id).run();
  if(!result.meta.changes)fail(409,'影片已加入、仍在處理，或課程權限已變更。');
  return {ok:true};
 }
 if(video.course_id!==course.id)fail(403,'掛載的影片請使用解除掛載。');
 if(data.confirmation!==video.title)fail(400,'請輸入影片全名以確認刪除。');
 const result=await db.prepare(`DELETE FROM videos WHERE id=? AND course_id=? AND title=? AND EXISTS(
   SELECT 1 FROM courses WHERE id=? AND (?='admin' OR teacher_id=?))`).bind(id,course.id,video.title,course.id,user.role,user.id).run();
 if(!result.meta.changes)fail(409,'影片或權限已變更，請重新整理。');
 const cleanup=cleanupDeletedVideo(env,course.id);
 if(ctx?.waitUntil)ctx.waitUntil(cleanup);else await cleanup;
 return {ok:true};
}

