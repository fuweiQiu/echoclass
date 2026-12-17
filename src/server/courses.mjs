export const COURSE_STATE={draft:0,published:1,archived:2};

export async function readCourse(db,id) {
  return db.prepare('SELECT * FROM courses WHERE id=?').bind(id).first();
}
export function canManageCourse(course,user) {
  return Boolean(course&&course.teacher_id!=='system'&&(user?.role==='admin'||(user?.role==='teacher'&&course.teacher_id===user.id)));
}
export async function canReadCourse(db,course,user) {
  if(!course||!user||user.mustChangePassword)return false;
  // The legacy public_demo flag now controls which published courses allow self-enrollment.
  if(course.public_demo&&course.published===COURSE_STATE.published)return true;
  if(canManageCourse(course,user))return true;
  if(user.role!=='student'||course.published!==COURSE_STATE.published)return false;
  return Boolean(await db.prepare('SELECT 1 AS enrolled FROM enrollments WHERE course_id=? AND user_id=?').bind(course.id,user.id).first());
}

export async function cleanupCourseMedia(env,courseId) {
  if(!env.FILES)return;
  try {
    const {results}=await env.DB.prepare('SELECT id,upload_id FROM course_media_cleanup WHERE course_id=?').bind(courseId).all();
    for(const file of results) {
      if(file.upload_id)await env.FILES.resumeMultipartUpload(file.id,file.upload_id).abort().catch(()=>{});
      await env.FILES.delete(file.id);
      await env.DB.prepare('DELETE FROM course_media_cleanup WHERE id=?').bind(file.id).run();
    }
  } catch {
    console.error('Course media cleanup pending.');
  }
}

