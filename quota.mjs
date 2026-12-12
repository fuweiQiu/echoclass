const DAY="datetime('now','+8 hours','start of day','-8 hours')";
const MONTH="datetime('now','+8 hours','start of month','-8 hours')";
const integer=(value,fallback)=>Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):fallback;
export function limits(env){
 return {daily:integer(env.DAILY_QUESTION_LIMIT,5),monthly:integer(env.MONTHLY_USER_QUESTION_LIMIT,150),siteMonthly:integer(env.MONTHLY_SITE_QUESTION_LIMIT,3000)};
}
const allowed=()=>null;
const quota=(code,message)=>({code,message,status:429});
export async function reserveDaily(env,id,user){
 const db=env.DB;
 const override=await db.prepare('SELECT daily_question_limit FROM users WHERE id=?').bind(user).first();
 const daily=override?.daily_question_limit??limits(env).daily;
 const result=await db.prepare(`INSERT OR IGNORE INTO question_usage(id,user_id,metered) SELECT ?,?,0
   WHERE ?=0 OR (SELECT COUNT(*) FROM question_usage WHERE user_id=? AND created_at>=${DAY})<?`).bind(id,user,daily,user,daily).run();
 if(result.meta.changes||await db.prepare('SELECT id FROM question_usage WHERE id=? AND user_id=?').bind(id,user).first())return allowed();
 return quota('QA_DAILY_LIMIT_EXCEEDED','今日提問已達 '+daily+' 次上限（網頁與 LINE 合計）。');
}
export async function reserveMonthly(env,id,user){
 const {monthly,siteMonthly}=limits(env),db=env.DB;
 const result=await db.prepare(`UPDATE question_usage SET metered=1 WHERE id=? AND user_id=? AND metered=0
   AND (SELECT COUNT(*) FROM question_usage WHERE user_id=? AND metered=1 AND created_at>=${MONTH})<?
   AND (SELECT COUNT(*) FROM question_usage WHERE metered=1 AND created_at>=${MONTH})<?`).bind(id,user,user,monthly,siteMonthly).run();
 if(result.meta.changes||(await db.prepare('SELECT metered FROM question_usage WHERE id=? AND user_id=?').bind(id,user).first())?.metered)return allowed();
 const personal=await db.prepare(`SELECT count(*) count FROM question_usage WHERE user_id=? AND metered=1 AND created_at>=${MONTH}`).bind(user).first();
 return quota('QA_QUOTA_EXCEEDED',personal.count>=monthly?'你的本月提問額度已用完。':'全站本月提問額度已用完。');
}
export async function tokensFor(env,id,user){
 if(!env.GEMINI_API_KEY)return allowed();
 const db=env.DB,userMax=integer(env.MONTHLY_USER_AI_TOKEN_LIMIT,650000),siteMax=integer(env.MONTHLY_SITE_AI_TOKEN_LIMIT,6500000);
 const reservation=8192,callId=id+':'+crypto.randomUUID();
 const result=await db.prepare(`INSERT INTO ai_token_usage(id,user_id,tokens) SELECT ?,?,?
  WHERE COALESCE((SELECT SUM(tokens) FROM ai_token_usage WHERE user_id=? AND created_at>=${MONTH}),0)+?<=?
  AND COALESCE((SELECT SUM(tokens) FROM ai_token_usage WHERE created_at>=${MONTH}),0)+?<=?`)
  .bind(callId,user,reservation,user,reservation,userMax,reservation,siteMax).run();
 if(!result.meta.changes)return quota('QA_TOKEN_LIMIT_EXCEEDED','本月 AI 運算額度已用完。已快取的相同問題仍可查詢。');
 return {callId};
}
export async function settleTokens(env,reservation,tokens){
 if(!reservation?.callId||!Number.isFinite(tokens))return;
 await env.DB.prepare('UPDATE ai_token_usage SET tokens=? WHERE id=?').bind(Math.max(0,Math.round(tokens)),reservation.callId).run();
}
export function releaseQuestion(env,id,user){
 return env.DB.prepare('DELETE FROM question_usage WHERE id=? AND user_id=? AND NOT EXISTS(SELECT 1 FROM questions WHERE id=?)').bind(id,user,id).run();
}
