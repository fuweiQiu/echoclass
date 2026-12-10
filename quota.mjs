const DAY="datetime('now','+8 hours','start of day','-8 hours')";
const MONTH="datetime('now','+8 hours','start of month','-8 hours')";
const integer=(value,fallback)=>Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):fallback;
export function limits(env){
 return {daily:integer(env.DAILY_QUESTION_LIMIT,5),monthly:integer(env.MONTHLY_USER_QUESTION_LIMIT,150),siteMonthly:integer(env.MONTHLY_SITE_QUESTION_LIMIT,3000)};
}
export async function reserveQuestion(env,id,user){
 const {daily,monthly,siteMonthly}=limits(env),db=env.DB;
 const result=await db.prepare(`INSERT OR IGNORE INTO question_usage(id,user_id) SELECT ?,?
   WHERE (SELECT COUNT(*) FROM question_usage WHERE user_id=? AND created_at>=${DAY})<?
   AND (SELECT COUNT(*) FROM question_usage WHERE user_id=? AND created_at>=${MONTH})<?
   AND (SELECT COUNT(*) FROM question_usage WHERE created_at>=${MONTH})<?`).bind(id,user,user,daily,user,monthly,siteMonthly).run();
 if(result.meta.changes)return null;
 if(await db.prepare('SELECT id FROM question_usage WHERE id=? AND user_id=?').bind(id,user).first())return null;
 const counts=await db.prepare(`SELECT SUM(CASE WHEN user_id=? AND created_at>=${DAY} THEN 1 ELSE 0 END) today,
   SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) personal FROM question_usage WHERE created_at>=${MONTH}`).bind(user,user).first();
 if(counts?.today>=daily)return '今日提問已達 '+daily+' 次上限（網頁與 LINE 合計）。';
 if(counts?.personal>=monthly)return '你的本月提問額度已用完。';
 return '全站本月提問額度已用完。';
}

