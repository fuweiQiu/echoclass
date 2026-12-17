import {json} from './accounts.mjs';
import {answer} from './ai.mjs';
import {questionError} from './evidence.mjs';
import {answerWithFAQ,answerMetadata} from './faq.mjs';
import {reserveDaily,reserveMonthly,releaseQuestion} from './quota.mjs';
import {courseRevision,visibleVideosSQL} from './video-library.mjs';

const timeLimit=600000;
const pageSize=4;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const encoder=new TextEncoder();
const ownedCourse=`SELECT c.id,c.title FROM courses c LEFT JOIN enrollments e ON e.course_id=c.id AND e.user_id=?
  WHERE c.published=1 AND (c.public_demo=1 OR e.user_id IS NOT NULL)`;
const linkedStudent=`SELECT l.* FROM line_links l JOIN users u ON u.id=l.user_id
  WHERE l.line_id=? AND u.disabled=0 AND u.must_change_password=0 AND u.role='student'`;
export const lineEnabled=env=>Boolean(env.LINE_CHANNEL_SECRET&&env.LINE_CHANNEL_ACCESS_TOKEN);

async function verifySignature(secret,body,signature){
  if(!signature||signature.length!==44)return false;
  try{
    const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
    return crypto.subtle.verify('HMAC',key,Uint8Array.from(atob(signature),c=>c.charCodeAt(0)),body);
  }catch{return false;}
}

async function botLinks(env,code){
  let id=env.LINE_BOT_ID;
  if(!/^@[\w.-]+$/.test(id??'')){
    try{
      const r=await fetch('https://api.line.me/v2/bot/info',{
        headers:{authorization:'Bearer '+env.LINE_CHANNEL_ACCESS_TOKEN},signal:AbortSignal.timeout(4500)
      });
      if(r.ok)id=(await r.json()).basicId;
    }catch{}
  }
  const joinURL=typeof env.LINE_BOT_URL==='string'&&/^https:\/\/(line\.me|lin\.ee)\//.test(env.LINE_BOT_URL)?env.LINE_BOT_URL:'';
  if(!/^@[\w.-]+$/.test(id??''))return {botUrl:joinURL,launchUrl:''};
  const encoded=encodeURIComponent(id);
  return {botUrl:joinURL||'https://line.me/R/ti/p/'+encoded,
    launchUrl:'https://line.me/R/oaMessage/'+encoded+'/?'+encodeURIComponent(code)};
}

async function binding(req,env,user){
  if(!user)return json({error:'請先登入。'},401);
  if(user.role!=='student')return json({error:'LINE 助教綁定僅供正式學生使用。'},403);
  const db=env.DB;
  if(req.method==='GET'){
    const link=await first(db,`SELECT l.line_id,c.title course_title FROM line_links l
      LEFT JOIN courses c ON c.id=l.course_id WHERE l.user_id=?`,user.id);
    return json({enabled:lineEnabled(env),linked:Boolean(link),courseTitle:link?.course_title??''});
  }
  if(req.method==='DELETE'){
    await db.batch([db.prepare('DELETE FROM line_codes WHERE user_id=?').bind(user.id),
      db.prepare('DELETE FROM line_links WHERE user_id=?').bind(user.id)]);
    return json({ok:true});
  }
  if(req.method!=='POST')return json({error:'不支援此操作。'},405);
  if(!lineEnabled(env))return json({error:'此網站尚未連接 LINE 官方帳號。'},503);
  const data=await req.json(),course=data?.course_id;
  if(course!=null&&(typeof course!=='string'||!await first(db,ownedCourse+' AND c.id=?',user.id,course)))
    return json({error:'這門課尚未開放，或你目前沒有修課資格。'},403);
  const code=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();
  await run(db,'INSERT OR REPLACE INTO line_codes(user_id,code,expires,course_id) VALUES(?,?,?,?)',
    user.id,code,Date.now()+timeLimit,course??null);
  return json({code,...await botLinks(env,code),expiresIn:timeLimit/1000});
}

const textMessage=text=>({type:'text',text});
const postback=(label,data)=>({type:'postback',label,data,displayText:label});
const selectPrompt='請輸入「切換課程」選擇要提問的課程。';
const staleSelection='這組課程按鈕已失效，請輸入「切換課程」取得最新清單。';
const answerFailed='回答失敗，請稍後重新傳送這則問題。';
const answerTimedOut='回答失敗，這次生成逾時。請重新傳送這則問題。';
const slice=(value,length)=>Array.from(String(value)).slice(0,length).join('');

async function sendToLine(env,path,body,timeout,retryKey){
  const headers={authorization:'Bearer '+env.LINE_CHANNEL_ACCESS_TOKEN,'content-type':'application/json'};
  if(retryKey)headers['X-Line-Retry-Key']=retryKey;
  try{
    const response=await fetch('https://api.line.me/v2/bot/'+path,{
      method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)
    });
    if(!response.ok&&!(retryKey&&response.status===409))
      console.warn('LINE delivery rejected',path,response.status);
    return response.status;
  }catch{
    console.warn('LINE delivery interrupted',path);
    return 0;
  }
}

async function pushNotice(env,event,kind,text){
  const id=event.webhookEventId||event.message?.id;
  const hash=await crypto.subtle.digest('SHA-256',encoder.encode(kind+':'+id));
  const bytes=new Uint8Array(hash).slice(0,16);
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  const retryKey=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  const status=await sendToLine(env,'message/push',{to:event.source.userId,messages:[textMessage(text)]},1800,retryKey);
  return status===200||status===409;
}

async function showCourses(db,linked,nonce,offset=0){
  const courses=await rows(db,ownedCourse+' ORDER BY c.title,c.id LIMIT ? OFFSET ?',linked.user_id,pageSize+1,offset);
  if(!courses.length){
    await run(db,'UPDATE line_links SET selection_id=NULL,selection_expires=NULL WHERE line_id=? AND selection_id=?',linked.line_id,nonce);
    return offset?'目前沒有更多課程。'+selectPrompt:'目前沒有已發布的修課課程，請確認老師已將你加入修課名單。';
  }
  const message={type:'template',altText:'選擇 LINE 助教的提問課程',template:{type:'carousel',
    columns:courses.slice(0,pageSize).map(course=>({
      title:slice(course.title,40),text:'點選後檢查教材是否已就緒。',
      actions:[postback('選擇此課程','course:'+nonce+':'+course.id)]
    }))}};
  const actions=[];
  if(offset)actions.push(postback('上一頁','page:'+nonce+':'+(offset-pageSize)));
  if(courses.length>pageSize)actions.push(postback('下一頁','page:'+nonce+':'+(offset+pageSize)));
  actions.push(postback('取消切換','cancel:'+nonce));
  message.quickReply={items:actions.map(action=>({type:'action',action}))};
  return {messages:[message]};
}

async function setCourse(db,linked,course,nonce=null){
  if(!await first(db,ownedCourse+' AND c.id=?',linked.user_id,course))
    return '課程權限已變更。'+selectPrompt;
  if(!await first(db,visibleVideosSQL+' LIMIT 1',course))
    return '這門課目前沒有可觀看的影片，暫時無法提問。'+(nonce?'請改選其他課程，或重新輸入「切換課程」。':selectPrompt);
  const changed=await run(db,`UPDATE line_links SET course_id=?,context_id=?,selection_id=NULL,selection_expires=NULL
    WHERE line_id=? AND user_id=? AND selection_id IS ? AND (? IS NULL OR selection_expires>?)
      AND EXISTS(${ownedCourse} AND c.id=?) AND EXISTS(${visibleVideosSQL})`,
    course,crypto.randomUUID(),linked.line_id,linked.user_id,nonce,nonce,Date.now(),linked.user_id,course,course);
  if(!changed.meta.changes)return staleSelection;
  const current=await first(db,'SELECT title FROM courses WHERE id=?',course);
  return '已選擇「'+(current?.title??'課程')+'」，請輸入與這門課教材有關的問題。';
}

async function redeem(db,lineId,code){
  const now=Date.now();
  const valid=await first(db,`SELECT lc.user_id,lc.course_id FROM line_codes lc JOIN users u ON u.id=lc.user_id
    WHERE code=? AND expires>? AND u.disabled=0 AND u.must_change_password=0 AND u.role='student'`,code,now);
  if(!valid)return '綁定碼已使用或過期，請回到網站重新取得。';
  const results=await db.batch([
    db.prepare(`INSERT OR REPLACE INTO line_links(line_id,user_id,course_id)
      SELECT ?,lc.user_id,NULL FROM line_codes lc JOIN users u ON u.id=lc.user_id
      WHERE lc.code=? AND lc.expires>? AND u.disabled=0 AND u.must_change_password=0 AND u.role='student'`).bind(lineId,code,Date.now()),
    db.prepare('DELETE FROM line_codes WHERE code=?').bind(code)
  ]);
  if(!results[0].meta.changes)return '綁定碼已使用或過期，請回到網站重新取得。';
  return '綁定成功。'+(valid.course_id?await setCourse(db,{line_id:lineId,user_id:valid.user_id},valid.course_id):selectPrompt);
}

function answerReply(result,origin,course){
  let text=(result.cached?'【常見問題】\n':'')+(result.status==='answered'?'【找到教材依據】\n':'')+result.answer.slice(0,1550);
  for(const [index,source] of result.sources.slice(0,4).entries()){
    const url=new URL('/',origin);
    url.search=new URLSearchParams({course,video:source.video_id,t:String(Math.floor(source.start))}).toString();
    const seconds=Math.floor(source.start),start=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
    text+='\n\n〔'+(source.number||index+1)+'〕'+source.title+' '+start+'\n'+
      String(source.excerpt||source.text||'').slice(0,250)+'\n'+url;
  }
  return text.slice(0,4700);
}

async function ask(env,event,input,linked,origin,signal){
  const db=env.DB,course=await first(db,ownedCourse+' AND c.id=?',linked.user_id,linked.course_id);
  if(!course||!linked.context_id){
    if(linked.course_id&&!course)await run(db,'UPDATE line_links SET course_id=NULL WHERE line_id=? AND user_id=? AND course_id=?',
      linked.line_id,linked.user_id,linked.course_id);
    return selectPrompt;
  }
  if(!await first(db,visibleVideosSQL+' LIMIT 1',course.id))
    return '目前課程沒有可播放的影片。'+selectPrompt;
  const validation=questionError(input);
  if(validation)return validation.message;
  if(signal.aborted)return answerTimedOut;
  const questionId='line-'+String(event.webhookEventId||event.message.id);
  const revision=await courseRevision(db,course.id);
  const scope={userId:linked.user_id,course:course.id,context:linked.context_id,revision};
  const reply=result=>({messages:[textMessage(answerReply(result,origin,course.id))],scope});
  const past=await first(db,'SELECT answer,sources,answer_meta FROM questions WHERE id=? AND user_id=? AND line_context=?',questionId,linked.user_id,linked.context_id);
  if(past){
    const available=await rows(db,visibleVideosSQL,course.id);
    return reply({answer:past.answer,...JSON.parse(past.answer_meta||'{}'),
      sources:JSON.parse(past.sources).filter(x=>available.some(v=>v.id===x.video_id))});
  }
  const daily=await reserveDaily(env,questionId,linked.user_id);
  if(daily)return daily.message;
  try{
    signal.throwIfAborted();
    const showedWaiting=await pushNotice(env,event,'waiting','正在生成回應，請稍候。');
    if(!showedWaiting&&!signal.aborted)
      await sendToLine(env,'chat/loading/start',{chatId:event.source.userId,loadingSeconds:20},1200);
    signal.throwIfAborted();
    const recent=await rows(db,'SELECT question,answer FROM questions WHERE line_context=? AND user_id=? AND course_id=? AND id<>? ORDER BY rowid DESC LIMIT 4',
      linked.context_id,linked.user_id,course.id,questionId);
    const result=await answerWithFAQ(env,course.id,input,recent.reverse(),revision,{
      beforeNew:async()=>{const quota=await reserveMonthly(env,questionId,linked.user_id);if(quota)throw Object.assign(Error(quota.message),quota);},
      resolve:(...args)=>answer(...args,{id:questionId,user:linked.user_id},signal),
      signal
    });
    signal.throwIfAborted();
    const saved=await run(db,`INSERT OR IGNORE INTO questions(id,user_id,course_id,question,answer,sources,answer_meta,line_context)
      SELECT ?,?,?,?,?,?,?,? WHERE COALESCE((SELECT revision FROM course_content_version WHERE course_id=?),0)=?
      AND EXISTS(${ownedCourse} AND c.id=?)
      AND EXISTS(SELECT 1 FROM line_links l JOIN users u ON u.id=l.user_id WHERE l.line_id=? AND l.user_id=?
        AND l.context_id=? AND l.selection_id IS NULL AND u.disabled=0 AND u.must_change_password=0 AND u.role='student')`,
      questionId,linked.user_id,course.id,input,result.answer,JSON.stringify(result.sources),answerMetadata(result),linked.context_id,
      course.id,revision,linked.user_id,course.id,linked.line_id,linked.user_id,linked.context_id);
    if(saved.meta.changes)return reply(result);
    await releaseQuestion(env,questionId,linked.user_id);
    return '課程或教材狀態已變更，請確認修課資格後重新提問。';
  }catch(error){
    await releaseQuestion(env,questionId,linked.user_id);
    if(signal.aborted){
      console.warn('LINE answer timed out');
      return answerTimedOut;
    }
    if(!error.status||error.status>=500)console.warn('LINE answer failed',error.status??500);
    return error.status&&error.status<500?error.message:
      error.status?'回答失敗。'+error.message:answerFailed;
  }
}

async function eventReply(env,event,origin,signal){
  const db=env.DB,id=event.source.userId;
  const input=event.type==='message'?event.message.text.trim():'';
  if(/^(?:[a-f0-9]{16}|[a-f0-9]{32})$/i.test(input))return redeem(db,id,input.toUpperCase());
  const linked=await first(db,linkedStudent,id);
  if(!linked)return '請先登入回課網站，取得 LINE 綁定碼並貼到此對話。';
  if(event.type==='postback'){
    const [operation,nonce,value]=String(event.postback?.data??'').split(':');
    if(!nonce||nonce!==linked.selection_id||linked.selection_expires<=Date.now())return staleSelection;
    if(operation==='page'&&/^\d{1,5}$/.test(value)&&Number(value)%pageSize===0)
      return showCourses(db,linked,nonce,Number(value));
    if(operation==='course'&&value)return setCourse(db,linked,value,nonce);
    if(operation!=='cancel')return staleSelection;
    await run(db,'UPDATE line_links SET selection_id=NULL,selection_expires=NULL WHERE line_id=? AND selection_id=?',id,nonce);
    return linked.course_id?'已取消切換，可繼續提問。':'已取消切換。'+selectPrompt;
  }
  if(input==='解除綁定'){
    await run(db,'DELETE FROM line_links WHERE line_id=? AND user_id=?',id,linked.user_id);
    return '已解除綁定。';
  }
  if(/^(課程|切換課程|我的課程)$/.test(input)){
    const nonce=crypto.randomUUID();
    await run(db,'UPDATE line_links SET selection_id=?,selection_expires=? WHERE line_id=? AND user_id=?',nonce,Date.now()+timeLimit,id,linked.user_id);
    return showCourses(db,linked,nonce);
  }
  if(linked.selection_id){
    if(linked.selection_expires>Date.now())return '請先點選提問課程，或按「取消切換」。';
    await run(db,'UPDATE line_links SET selection_id=NULL,selection_expires=NULL WHERE line_id=? AND selection_id=?',id,linked.selection_id);
    return staleSelection;
  }
  return ask(env,event,input,linked,origin,signal);
}

function readReceipt(value){
  try{
    const result=JSON.parse(value);
    if(Array.isArray(result?.messages))return result;
  }catch{}
  return {messages:[textMessage(value)]};
}

async function deliverEvent(env,event,eid,origin,signal){
  const db=env.DB,claim=crypto.randomUUID(),now=Date.now();
  const pending='~pending~';
  const receipt=await db.prepare(`INSERT INTO line_receipts(id,reply,created,claim_id,claim_until) VALUES(?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET claim_id=excluded.claim_id,claim_until=excluded.claim_until
      WHERE line_receipts.reply<>'' AND (line_receipts.claim_until IS NULL OR line_receipts.claim_until<=?)
    RETURNING reply`).bind(eid,pending,now,claim,now+90000,now).first();
  if(!receipt)return (await first(db,'SELECT reply FROM line_receipts WHERE id=?',eid))?.reply==='';
  try{
    let reply;
    if(receipt.reply===pending){
      let result;
      try{result=await eventReply(env,event,origin,signal);}
      catch{
        console.warn('LINE event processing failed');
        result=answerFailed;
      }
      reply=typeof result==='string'?{messages:[textMessage(result)]}:result;
      await run(db,'UPDATE line_receipts SET reply=? WHERE id=? AND claim_id=?',JSON.stringify(reply),eid,claim);
    }else reply=readReceipt(receipt.reply);
    if(reply.scope){
      const {userId,course,context,revision}=reply.scope;
      const current=await first(db,linkedStudent,event.source.userId);
      if(current?.user_id!==userId||current.course_id!==course||current.context_id!==context||current.selection_id||
        !await first(db,ownedCourse+' AND c.id=?',userId,course)||await courseRevision(db,course)!==revision)
        reply={messages:[textMessage('課程或教材狀態已變更。'+selectPrompt)]};
    }
    const payload={replyToken:event.replyToken,messages:reply.messages};
    const firstStatus=await sendToLine(env,'message/reply',payload,2800);
    const retry=firstStatus===0||firstStatus>=500;
    const status=retry?await sendToLine(env,'message/reply',payload,2800):firstStatus;
    let delivered=status===200;
    if((!retry&&status===400)||status===429)
      delivered=await pushNotice(env,event,'replyFailed',answerFailed);
    if(!delivered)return false;
    await run(db,"UPDATE line_receipts SET reply='' WHERE id=? AND claim_id=?",eid,claim);
    console.info('LINE reply delivered');
    return true;
  }finally{
    await run(db,'UPDATE line_receipts SET claim_id=NULL,claim_until=NULL WHERE id=? AND claim_id=?',eid,claim);
  }
}

export async function line(req,env,user,path,ctx){
  if(path==='/api/line-bind')return binding(req,env,user);
  if(path!=='/api/line-webhook'||req.method!=='POST')return json({error:'無此操作。'},404);
  if(!lineEnabled(env))return json({error:'此網站尚未連接 LINE 官方帳號。'},503);
  const raw=await req.arrayBuffer();
  if(!await verifySignature(env.LINE_CHANNEL_SECRET,raw,req.headers.get('x-line-signature'))){
    console.warn('LINE webhook invalid signature');
    return json({error:'簽章無效。'},401);
  }
  const {events}=JSON.parse(new TextDecoder().decode(raw));
  if(!Array.isArray(events))return json({error:'格式錯誤。'},400);
  const supported=events.filter(event=>event?.source?.type==='user'&&event.source.userId&&event.replyToken&&
    (event.webhookEventId||event.message?.id)&&
    (event.type==='message'&&event.message?.type==='text'||event.type==='postback'));
  console.info('LINE webhook accepted',events.length,supported.length);
  if(!supported.length)return json({ok:true});
  const origin=new URL(req.url).origin,signal=AbortSignal.timeout(19000);
  const deliver=async()=>{
    let success=true;
    for(const event of supported){
      const eid=event.webhookEventId||event.message.id;
      if(!await deliverEvent(env,event,eid,origin,signal))success=false;
    }
    await run(env.DB,'DELETE FROM line_receipts WHERE created<?',Date.now()-3*86400000);
    if(!success)console.warn('LINE webhook reply failed');
    return success;
  };
  if(ctx?.waitUntil)ctx.waitUntil(deliver().catch(()=>console.error('LINE webhook processing failed')));
  else if(!await deliver())return json({error:'LINE 回覆傳送失敗，請稍後重試。'},502);
  return json({ok:true});
}
