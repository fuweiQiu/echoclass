import {json} from './accounts.mjs';
import {canManageCourse,readCourse} from './courses.mjs';
import {startAsset,shortId} from './short-assets.mjs';
import {fail,first,freezeScript,scriptAction,shortEnabled,studioData} from './short-scripts.mjs';
import {youtubeEnabled} from './youtube.mjs';

export async function shortStudio(req,env,user){
  if(!shortEnabled(env))fail(404,'本站尚未啟用短影音腳本。');
  if(!user||user.demo||!['teacher','admin'].includes(user.role))fail(403,'需要正式的教師或管理員權限。');
  if(!['GET','POST'].includes(req.method))fail(405,'不支援此操作。');
  const read=req.method==='GET',data=read?null:await req.json();
  const id=read?new URL(req.url).searchParams.get('course'):data?.course_id;
  const course=id&&await readCourse(env.DB,id);
  if(!canManageCourse(course,user))fail(403,'沒有此課程的管理權限。');
  if(read)return json({youtubeEnabled:youtubeEnabled(env),...await studioData(env.DB,course,user)});
  if(['freeze','auto'].includes(data.action))return json(await freezeScript(env.DB,user,course,data),201);
  const script=shortId.test(data.script_id??'')&&await first(env.DB,'SELECT * FROM shorts WHERE id=? AND course_id=?',data.script_id,course.id);
  if(!script)fail(404,'找不到這份腳本。');
  if(data.action==='asset')return json(await startAsset(env,user,course,script,data),201);
  return json(await scriptAction(env,user,course,script,data));
}
