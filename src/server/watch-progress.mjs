import {visibleVideo,visibleVideosSQL} from './video-library.mjs';
const idPattern=/^[\da-f-]{36}$/i;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const safeTime=(n,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=max;
function mergeRanges(existing,incoming){
 const ordered=[...existing,...incoming].sort((a,b)=>a[0]-b[0]);
 const merged=[];
 for(const pair of ordered){
  const last=merged.at(-1);
  if(last&&pair[0]<=last[1]+0.05)last[1]=Math.max(last[1],pair[1]);
  else merged.push([...pair]);
 }
 return merged;
}
function watchedPercent(ranges,duration){
 return duration?Math.min(100,Math.round(ranges.reduce((sum,[a,b])=>sum+b-a,0)/duration*1000)/10):0;
}
export async function watchState(db,user,course){
 if(!user)return {progress:[],watch:{}};
 const {results}=await db.prepare(`SELECT c.id,p.video_id completed,w.position,w.duration,w.ranges FROM (${visibleVideosSQL}) c
  LEFT JOIN progress p ON p.video_id=c.id AND p.user_id=?
  LEFT JOIN video_watch w ON w.video_id=c.id AND w.user_id=?`).bind(course,user.id,user.id).all();
 return {
  progress:results.filter(v=>v.completed).map(v=>v.id),
  watch:Object.fromEntries(results.filter(v=>v.duration).map(v=>[v.id,{position:v.position,percent:v.completed?100:watchedPercent(JSON.parse(v.ranges),v.duration)}]))
 };
}
export async function reportViewing(db,user,course,body){
 if(!user)return {ok:true,completed:false};
 const video=await visibleVideo(db,course,body.video_id||'');
 if(!video)fail(403,'此課程無法存取這支影片。');
 const view=String(body.view_id||'');
 if(!idPattern.test(view))fail(400,'播放識別碼無效。');
 const stmt=(sql,...args)=>db.prepare(sql).bind(...args);
 if(body.event==='open'){
  await stmt("INSERT OR IGNORE INTO video_watch_events(id,user_id,course_id,video_id,kind) VALUES(?,?,?,?,'open')",'open:'+user.id+':'+view,user.id,course,video.id).run();
  return {ok:true};
 }
 if(body.event!=='tick'||!safeTime(body.duration,86400)||body.duration<1||!safeTime(body.position,body.duration+0.25)||
    !Array.isArray(body.ranges)||body.ranges.length>24||
    !body.ranges.every(x=>Array.isArray(x)&&x.length===2&&safeTime(x[0],body.duration)&&safeTime(x[1],body.duration+0.25)&&x[1]>x[0]&&x[1]-x[0]<=25))
  fail(400,'觀看進度格式無效。');
 if(!await first(db,'SELECT id FROM video_watch_events WHERE id=? AND course_id=? AND video_id=?','open:'+user.id+':'+view,course,video.id))
  fail(409,'請先開始播放影片。');
 const storedRanges=body.ranges.map(([a,b])=>[a,Math.min(body.duration,b)]).filter(([a,b])=>b>a);
 for(let attempt=0;attempt<4;attempt++){
  const before=await first(db,'SELECT * FROM video_watch WHERE user_id=? AND video_id=?',user.id,video.id);
  if(before?.duration&&Math.abs(before.duration-body.duration)>Math.max(2,before.duration*.05))
    fail(409,'影片長度已變更，請重新開啟影片。');
  const duration=before?.duration||body.duration;
  const position=Math.min(duration,body.position);
  const ranges=mergeRanges(JSON.parse(before?.ranges||'[]'),storedRanges.map(([a,b])=>[a,Math.min(b,duration)]).filter(([a,b])=>b>a));
  if(ranges.length>2048)fail(400,'目前觀看區段太多，請繼續播放後重試。');
  const once=ranges.reduce((sum,[a,b])=>sum+b-a,0)>=duration*.8;
  const version=(before?.version||0)+1;
  const stamp=Math.max(Date.now(),(before?.updated_at||0)+1);
  const guard='EXISTS(SELECT 1 FROM video_watch WHERE user_id=? AND video_id=? AND version=? AND updated_at=?)';
  const commands=[
   stmt(`INSERT INTO video_watch(user_id,video_id,ranges,position,duration,version,updated_at) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(user_id,video_id) DO UPDATE SET ranges=excluded.ranges,position=excluded.position,
     duration=excluded.duration,version=excluded.version,updated_at=excluded.updated_at
     WHERE video_watch.version=?`,user.id,video.id,JSON.stringify(ranges),position,duration,version,stamp,before?.version??-1)
  ];
  if(once){
   commands.push(stmt(`INSERT OR IGNORE INTO video_watch_events(id,user_id,course_id,video_id,kind) SELECT ?,?,?,?,'complete'
     WHERE ${guard} AND NOT EXISTS(SELECT 1 FROM progress WHERE user_id=? AND video_id=?)`,
     'complete:'+user.id+':'+video.id,user.id,course,video.id,user.id,video.id,version,stamp,user.id,video.id));
   commands.push(stmt('INSERT OR IGNORE INTO progress(user_id,video_id) SELECT ?,? WHERE '+guard,
     user.id,video.id,user.id,video.id,version,stamp));
  }
  const result=await db.batch(commands);
  if(result[0].meta.changes){
   const completed=!!await first(db,'SELECT 1 AS completed FROM progress WHERE user_id=? AND video_id=?',user.id,video.id);
   return {ok:true,completed,percent:completed?100:watchedPercent(ranges,duration),position};
  }
 }
 fail(409,'進度剛在其他分頁更新，請再試一次。');
}

