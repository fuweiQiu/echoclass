import {answer} from './ai.mjs';
import {canReadCourse,readCourse} from './courses.mjs';
import {courseRevision,visibleVideosSQL} from './video-library.mjs';
import {limits,reserveDaily,reserveMonthly} from './quota.mjs';
import {answerMetadata,answerWithFAQ} from './faq.mjs';
import {questionError} from './evidence.mjs';
const idPattern=/^[\da-f-]{36}$/i;
const fail=(status,message,code)=>{throw Object.assign(Error(message),{status,code});};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
const run=(db,sql,...args)=>stmt(db,sql,...args).run();
const all=async(db,sql,...args)=>(await stmt(db,sql,...args).all()).results;
const TURN_TIMEOUT=90000;
const titleOf=question=>Array.from(question).slice(0,36).join('');
function parseSources(raw){try{return JSON.parse(raw||'[]');}catch{return [];}}
function parseMeta(raw,sources){try{const data=JSON.parse(raw||'{}');return data.status?data:{status:parseSources(sources).length?'answered':'no_match'};}catch{return {};}}
async function ownConversation(db,user,course,id){
 const chat=await first(db,'SELECT * FROM conversations WHERE id=? AND course_id=? AND user_id=?',id,course,user.id);
 if(!chat)fail(404,'找不到這個對話。');
 return chat;
}
async function expireTurns(db,id){
 const expired=await first(db,"SELECT id FROM qa_turns WHERE conversation_id=? AND state='pending' AND until<? LIMIT 1",id,Date.now());
 if(!expired)return;
 const nonce=crypto.randomUUID();
 await db.batch([
  stmt(db,"UPDATE qa_turns SET state='failed',error='回答逾時，請重新嘗試。',error_code='QA_TIMEOUT',lease=? WHERE conversation_id=? AND state='pending' AND until<?",nonce,id,Date.now()),
  stmt(db,"DELETE FROM question_usage WHERE id IN (SELECT id FROM qa_turns WHERE conversation_id=? AND state='failed' AND lease=?)",id,nonce)
 ]);
}
function conversationList(db,user,course){
 return all(db,'SELECT id,title,updated_at FROM conversations WHERE user_id=? AND course_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 50',user.id,course);
}
async function conversationMessages(db,id,course,before){
 await expireTurns(db,id);
 const visible=new Set((await all(db,visibleVideosSQL,course)).map(v=>v.id));
 const rows=await all(db,`SELECT * FROM (SELECT t.rowid cursor,t.id,t.question,t.state,t.error,t.error_code,t.created_at,
  q.answer,q.sources,q.answer_meta,s.question_id IS NOT NULL shared
  FROM qa_turns t LEFT JOIN questions q ON q.id=t.id LEFT JOIN question_shares s ON s.question_id=q.id
  WHERE t.conversation_id=? AND t.rowid<? ORDER BY t.rowid DESC LIMIT 41) ORDER BY cursor`,id,before);
 const hasMore=rows.length>40;
 if(hasMore)rows.shift();
 return {hasMore,messages:rows.map(({sources,answer_meta,...row})=>({...row,...parseMeta(answer_meta,sources),sources:parseSources(sources).map(s=>visible.has(s.video_id)?s:{
   video_id:s.video_id,title:s.title,removed:true
 })}))};
}
async function createConversation(db,user,course,title='新對話'){
 const id=crypto.randomUUID();
 await run(db,'INSERT INTO conversations(id,user_id,course_id,title) VALUES(?,?,?,?)',id,user.id,course,title);
 return id;
}
async function resolvedAnswer(db,id,state,course){
 if(state==='pending')return {id,state};
 const q=await first(db,`SELECT q.answer,q.sources,q.answer_meta,s.question_id IS NOT NULL shared
  FROM questions q LEFT JOIN question_shares s ON s.question_id=q.id WHERE q.id=?`,id);
 const scope=new Set((await all(db,visibleVideosSQL,course)).map(v=>v.id));
 return {id,state,answer:q?.answer||'',shared:Boolean(q?.shared),...parseMeta(q?.answer_meta,q?.sources),
  sources:parseSources(q?.sources).map(s=>scope.has(s.video_id)?s:{video_id:s.video_id,title:s.title,removed:true})};
}
export async function chatAPI(env,user,course,path,body,params){
 const db=env.DB;
 if(path==='/api/conversations'){
  if(!user)fail(401,'請先登入以保留課程對話。');
  if(body===null)return {conversations:await conversationList(db,user,course),limits:limits(env)};
  return {id:await createConversation(db,user,course)};
 }
 if(path==='/api/conversation'){
  if(!user)fail(401,'請先登入。');
  const chat=await ownConversation(db,user,course,params.get('id')||'');
  const requested=Number(params.get('before')||Number.MAX_SAFE_INTEGER);
  const before=Number.isSafeInteger(requested)&&requested>0?requested:Number.MAX_SAFE_INTEGER;
  return {id:chat.id,...await conversationMessages(db,chat.id,course,before)};
 }
 const question=typeof body?.question==='string'?body.question.trim():'';
 const retry=body?.retry===true;
 const validation=retry?null:questionError(body?.question);
 if(validation)fail(400,validation.message,validation.code);
 if(!user){
  if(retry)fail(401,'請重新送出問題。');
  const history=Array.isArray(body.history)?body.history.slice(-3).map(q=>({question:String(q?.question||'').slice(0,100)})):[];
  return answerWithFAQ({...env,GEMINI_API_KEY:''},course,question,history,await courseRevision(db,course),{resolve:answer});
 }
 const id=body.request_id||crypto.randomUUID();
 if(!idPattern.test(id))fail(400,'訊息識別碼不正確。');
 let conversation=body.conversation_id;
 if(!conversation){
  if(retry)fail(400,'請指定原對話。');
  conversation=(await conversationList(db,user,course))[0]?.id||await createConversation(db,user,course,titleOf(question));
 }
 await ownConversation(db,user,course,conversation);
 await expireTurns(db,conversation);
 const token=crypto.randomUUID(),until=Date.now()+TURN_TIMEOUT;
 const existing=await first(db,'SELECT * FROM qa_turns WHERE id=? AND conversation_id=?',id,conversation);
 if(existing?.state==='completed'||existing?.state==='pending')return resolvedAnswer(db,id,existing.state,course);
 let saved;
 if(existing){
  if(!retry)return {id,state:'failed',status:'failed',error:existing.error,code:existing.error_code};
  saved=await run(db,`UPDATE qa_turns SET state='pending',error=NULL,error_code=NULL,lease=?,until=? WHERE id=? AND conversation_id=? AND state='failed'
    AND NOT EXISTS(SELECT 1 FROM qa_turns WHERE conversation_id=? AND state='pending')`,token,until,id,conversation,conversation);
 }else{
  if(retry)fail(404,'找不到可重試的訊息。');
  saved=await run(db,`INSERT OR IGNORE INTO qa_turns(id,conversation_id,question,state,lease,until)
    SELECT ?,?,?,'pending',?,? WHERE NOT EXISTS(SELECT 1 FROM qa_turns WHERE conversation_id=? AND state='pending')`,id,conversation,question,token,until,conversation);
 }
 if(!saved.meta.changes){
  const present=await first(db,'SELECT state FROM qa_turns WHERE id=? AND conversation_id=?',id,conversation);
  if(present&&present.state!=='failed')return resolvedAnswer(db,id,present.state,course);
  fail(409,'此對話還有問題正在處理，請稍後再試。');
 }
 const daily=await reserveDaily(env,id,user.id);
 if(daily){
  if(existing)await run(db,"UPDATE qa_turns SET state='failed',error=?,error_code=?,lease=NULL WHERE id=? AND lease=?",daily.message,daily.code,id,token);
  else await run(db,'DELETE FROM qa_turns WHERE id=? AND lease=?',id,token);
  fail(daily.status,daily.message,daily.code);
 }
 const text=existing?.question||question;
 await run(db,"UPDATE conversations SET title=CASE WHEN title='新對話' THEN ? ELSE title END,updated_at=CURRENT_TIMESTAMP WHERE id=?",titleOf(text),conversation);
 try{
  const revision=await courseRevision(db,course);
  const history=(await all(db,`SELECT q.question,q.answer FROM qa_turns t JOIN questions q ON q.id=t.id
    WHERE t.conversation_id=? AND t.state='completed' AND t.rowid<(SELECT rowid FROM qa_turns WHERE id=?)
    ORDER BY t.rowid DESC LIMIT 6`,conversation,id)).reverse();
  const result=await answerWithFAQ(env,course,text,history,revision,{
    beforeNew:async()=>{const quota=await reserveMonthly(env,id,user.id);if(quota)fail(quota.status,quota.message,quota.code);},
    resolve:(...args)=>answer(...args,{id,user:user.id})
  });
  if(!await canReadCourse(db,await readCourse(db,course),user))fail(403,'課程存取權已變更。','COURSE_ACCESS_DENIED');
  const commit=crypto.randomUUID();
  const operations=await db.batch([
   stmt(db,`UPDATE qa_turns SET state='completed',lease=?,until=NULL WHERE id=? AND lease=? AND state='pending'
     AND until>=? AND COALESCE((SELECT revision FROM course_content_version WHERE course_id=?),0)=?`,commit,id,token,Date.now(),course,revision),
   stmt(db,`INSERT OR IGNORE INTO questions(id,user_id,course_id,question,answer,sources,answer_meta)
     SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM qa_turns WHERE id=? AND state='completed' AND lease=?)`,
     id,user.id,course,text,result.answer,JSON.stringify(result.sources),answerMetadata(result),id,commit)
  ]);
  if(!operations[0].meta.changes)fail(409,'教材或處理狀態有變更，請重新嘗試。','QA_SOURCE_CHANGED');
  return {...result,id,state:'completed',conversation_id:conversation};
 }catch(e){
  const error=e.status?e.message:'暫時無法取得回答，請重新嘗試。';
  const code=e.code||'QA_SERVICE_FAILED',failure=crypto.randomUUID();
  await db.batch([
    stmt(db,"UPDATE qa_turns SET state='failed',error=?,error_code=?,lease=? WHERE id=? AND state='pending' AND lease=?",error,code,failure,id,token),
    stmt(db,"DELETE FROM question_usage WHERE id=? AND user_id=? AND EXISTS(SELECT 1 FROM qa_turns WHERE id=? AND state='failed' AND lease=?)",id,user.id,id,failure)
  ]);
  return {id,state:'failed',status:'failed',code,error,sources:[],conversation_id:conversation};
 }
}
