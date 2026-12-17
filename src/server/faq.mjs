import {faqKey,faqSignature,faqSimilarity} from './evidence.mjs';
import {courseRevision} from './video-library.mjs';
import {embeddingModel,generationModel} from './semantic-index.mjs';
const TTL=86400000;
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const parse=(raw,fallback)=>{try{return JSON.parse(raw)||fallback;}catch{return fallback;}};
const engine=env=>env.GEMINI_API_KEY?`grounded-v1:${generationModel(env)}:${embeddingModel(env)}:`:'evidence-v2:local:';

async function embed(env,text,signal){
 if(!env.GEMINI_API_KEY)return null;
 try{
  const model=embeddingModel(env);
  const timeout=AbortSignal.timeout(4500);
  const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':embedContent',{
   method:'POST',signal:signal?AbortSignal.any([timeout,signal]):timeout,
   headers:{'content-type':'application/json','x-goog-api-key':env.GEMINI_API_KEY},
   body:JSON.stringify({model:'models/'+model,content:{parts:[{text}]},taskType:'SEMANTIC_SIMILARITY',outputDimensionality:128})
  });
  const raw=response.ok?(await response.json()).embedding?.values:null;
  if(!Array.isArray(raw)||raw.length!==128||!raw.every(Number.isFinite))return null;
  const magnitude=Math.hypot(...raw);
  return magnitude?{model,vector:raw.map(x=>x/magnitude)}:null;
 }catch{return null;}
}
function cosine(a,b){
 if(!a?.vector||!b?.vector||a.model!==b.model)return 0;
 return a.vector.reduce((n,value,i)=>n+value*(b.vector[i]||0),0);
}
async function verifySources(db,course,result){
 if(result?.status!=='answered'||!Array.isArray(result.sources)||!result.sources.length||result.sources.length>4)return false;
 const ids=result.sources.map(s=>s.segment_id);
 if(ids.some(x=>typeof x!=='string'))return false;
 const {results}=await db.prepare(`SELECT s.id,s.video_id,s.text,s.start,s.end FROM segments s JOIN course_video_scope m ON m.video_id=s.video_id
   LEFT JOIN video_jobs j ON j.id=s.video_id WHERE m.course_id=? AND s.id IN (${ids.map(()=>'?').join(',')}) AND (j.id IS NULL OR j.status='completed')`).bind(course,...ids).all();
 return result.sources.every(source=>results.some(r=>r.id===source.segment_id&&r.video_id===source.video_id&&
   r.text===source.text&&r.start===source.start&&r.end===source.end&&typeof source.excerpt==='string'&&r.text.includes(source.excerpt)));
}
async function hit(db,course,row,type,revision){
 const answer=parse(row.response,null);
 if(!row||!await verifySources(db,course,answer)||revision!==await courseRevision(db,course))return null;
 const updated=await run(db,`UPDATE faq_cache SET hits=hits+1,last_hit=CURRENT_TIMESTAMP WHERE course_id=? AND query=? AND expires>?
  AND COALESCE((SELECT revision FROM course_content_version WHERE course_id=?),0)=?`,
  course,row.query,Date.now(),course,revision);
 return updated.meta.changes?{...answer,cached:true,match:type}:null;
}
export async function answerWithFAQ(env,course,question,history,revision,{beforeNew,resolve,signal}){
 signal?.throwIfAborted();
 const db=env.DB;
 const key=engine(env)+faqKey(question);
 if(!history.length){
  const exact=await first(db,'SELECT query,response FROM faq_cache WHERE course_id=? AND query=? AND expires>?',course,key,Date.now());
  if(exact){
   const cached=await hit(db,course,exact,'exact',revision);
   if(cached)return cached;
  }
 }
 if(beforeNew)await beforeNew();
 if(history.length)return resolve(env,course,question,history);
 const signature=faqSignature(question),prefix=engine(env);
 const {results}=await db.prepare(`SELECT query,response,signature,embedding FROM faq_cache WHERE course_id=? AND expires>? AND substr(query,1,?)=?
   ORDER BY hits DESC,rowid DESC LIMIT 100`).bind(course,Date.now(),prefix.length,prefix).all();
 const candidates=results.map(row=>({row,score:faqSimilarity(signature,parse(row.signature,{}))}))
   .filter(x=>x.score>=.70).sort((a,b)=>b.score-a.score);
 let vector=null;
 for(const entry of candidates.slice(0,6)){
  if(entry.score===1){
   const cached=await hit(db,course,entry.row,'similar',revision);
   if(cached)return cached;
  }else if(entry.row.embedding){
   vector??=await embed(env,question,signal);
   if(entry.score>=.70&&cosine(vector,parse(entry.row.embedding,null))>=.96){
    const cached=await hit(db,course,entry.row,'similar',revision);
    if(cached)return cached;
   }
  }else if(entry.score>=.94){
   const cached=await hit(db,course,entry.row,'similar',revision);
   if(cached)return cached;
  }
 }
 signal?.throwIfAborted();
 const result=await resolve(env,course,question,history);
 if(result.status==='answered'&&result.sources.length&&!result.indexPending){
  if(env.GEMINI_API_KEY&&!vector)vector=await embed(env,question,signal);
  const {usageTokens,...stored}=result;
  await run(db,`INSERT INTO faq_cache(course_id,query,response,expires,signature,embedding) SELECT ?,?,?,?,?,?
    WHERE EXISTS(SELECT 1 FROM courses WHERE id=?) AND COALESCE((SELECT revision FROM course_content_version WHERE course_id=?),0)=?
    ON CONFLICT(course_id,query) DO UPDATE SET response=excluded.response,expires=excluded.expires,signature=excluded.signature,embedding=excluded.embedding`,
    course,key,JSON.stringify(stored),Date.now()+TTL,JSON.stringify(signature),vector?JSON.stringify(vector):null,course,course,revision);
  await run(db,'DELETE FROM faq_cache WHERE course_id=? AND expires<=?',course,Date.now());
 }
 return result;
}
export function answerMetadata(result){
 const {status='answered',mode,code,cached,match,retrieval,indexPending}=result;
 return JSON.stringify({status,mode,code,cached,match,retrieval,indexPending});
}

