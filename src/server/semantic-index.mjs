export const generationModel=env=>env.GEMINI_MODEL||'gemini-3.5-flash-lite';
export const embeddingModel=env=>env.GEMINI_EMBEDDING_MODEL||'gemini-embedding-001';

const dimensions=768;
const batchSize=16;
const pageSize=96;
const modelKey=env=>embeddingModel(env)+':'+dimensions;
const available=`FROM segments s JOIN videos v ON v.id=s.video_id
  LEFT JOIN video_jobs j ON j.id=v.id`;
const ready="(j.id IS NULL OR j.status='completed')";
const inCourse='EXISTS (SELECT 1 FROM course_video_scope m WHERE m.course_id=? AND m.video_id=v.id)';
const select='s.id segment_id,v.id video_id,v.title,s.start,s.end,s.text';
const statement=(db,sql,...args)=>db.prepare(sql).bind(...args);

async function embed(env,texts,task,batch=false,signal){
  const model=embeddingModel(env);
  const requests=texts.map(text=>({model:'models/'+model,content:{parts:[{text}]},taskType:task,outputDimensionality:dimensions}));
  const method=batch?'batchEmbedContents':'embedContent';
  const timeout=AbortSignal.timeout(batch?10000:6500);
  const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':'+method,{
    method:'POST',signal:signal?AbortSignal.any([timeout,signal]):timeout,
    headers:{'content-type':'application/json','x-goog-api-key':env.GEMINI_API_KEY},
    body:JSON.stringify(batch?{requests}:requests[0])
  });
  if(!response.ok)throw Error('Embedding request failed');
  const data=await response.json();
  const embeddings=batch?data.embeddings:[data.embedding];
  if(!Array.isArray(embeddings)||embeddings.length!==texts.length)throw Error('Wrong embedding count');
  return embeddings.map(entry=>{
    const values=entry?.values;
    if(!Array.isArray(values)||values.length!==dimensions||!values.every(Number.isFinite))throw Error('Invalid embedding');
    const norm=Math.hypot(...values);
    if(!norm||!Number.isFinite(norm))throw Error('Invalid embedding norm');
    return values.map(value=>value/norm);
  });
}

function pack(vector){
  // Scale by the largest component so small normalized values retain precision.
  const scale=127/Math.max(...vector.map(Math.abs));
  const bytes=Uint8Array.from(vector,value=>Math.round(value*scale));
  return btoa(String.fromCharCode(...bytes));
}

function similarity(query,encoded){
  const vector=atob(encoded);
  if(vector.length!==dimensions)return -1;
  let dot=0,norm=0;
  for(let i=0;i<dimensions;i++){
    const byte=vector.charCodeAt(i);
    const value=byte>127?byte-256:byte;
    dot+=query[i]*value;
    norm+=value*value;
  }
  return norm?dot/Math.sqrt(norm):-1;
}

function pendingStatement(env,course,limit){
  return statement(env.DB,`SELECT s.id,s.text ${available}
    LEFT JOIN segment_embeddings e ON e.segment_id=s.id AND e.model=?
    WHERE ${ready} AND e.segment_id IS NULL ${course?'AND '+inCourse:''}
    ORDER BY s.id LIMIT ?`,modelKey(env),...(course?[course]:[]),limit);
}

export async function embeddingPending(env,course){
  return Boolean(env.GEMINI_API_KEY&&await pendingStatement(env,course,1).first());
}

export async function indexEmbeddings(env,course,signal){
  if(!env.GEMINI_API_KEY)return 0;
  const {results}=await pendingStatement(env,course,batchSize).all();
  if(!results.length)return 0;
  // Keep long imported cues searchable from beginning to end while preserving their original time codes.
  const windows=results.map(row=>row.text.match(/[\s\S]{1,800}/gu));
  const vectors=await embed(env,windows.flat(),'RETRIEVAL_DOCUMENT',true,signal);
  let offset=0;
  const operations=await env.DB.batch(results.map((row,index)=>statement(env.DB,`INSERT OR IGNORE INTO segment_embeddings(segment_id,model,vector)
    SELECT s.id,?,? ${available} WHERE s.id=? AND s.text=? AND ${ready} ${course?'AND '+inCourse:''}`,
    modelKey(env),vectors.slice(offset,offset+=windows[index].length).map(pack).join('.'),row.id,row.text,...(course?[course]:[]))));
  return operations.reduce((n,result)=>n+result.meta.changes,0);
}

export async function coursePassages(db,course,video){
  const {results}=await statement(db,`SELECT ${select} ${available} WHERE ${ready} AND ${inCourse}
    ${video?'AND v.id=?':''} ORDER BY v.id,s.start,s.id`,course,...(video?[video]:[])).all();
  return results;
}

export async function semanticPassages(env,course,question,signal){
  const [query]=await embed(env,[question],'RETRIEVAL_QUERY',false,signal);
  const best=[];
  let cursor='';
  for(;;){
    signal?.throwIfAborted();
    const {results}=await statement(env.DB,`SELECT s.id,e.vector ${available}
      JOIN segment_embeddings e ON e.segment_id=s.id AND e.model=?
      WHERE ${ready} AND ${inCourse} AND s.id>? ORDER BY s.id LIMIT ?`,modelKey(env),course,cursor,pageSize).all();
    for(const row of results){
      const score=Math.max(...row.vector.split('.').map(vector=>similarity(query,vector)));
      if(score<0.60)continue;
      best.push({id:row.id,score});
      best.sort((a,b)=>b.score-a.score);
      if(best.length>6)best.pop();
    }
    if(results.length<pageSize)return best.map(row=>row.id);
    cursor=results.at(-1).id;
  }
}
