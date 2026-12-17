import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {Readable} from 'node:stream';
import worker from '../dist/server/index.js';
fs.mkdirSync('.local/media',{recursive:true});
const sql=new DatabaseSync(process.env.ECHO_DATABASE||'.local/classroom.sqlite');
sql.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS migrations(id TEXT PRIMARY KEY)');
for(const filename of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){
 if(!sql.prepare('SELECT id FROM migrations WHERE id=?').get(filename)){
  sql.exec('BEGIN');try{sql.exec(fs.readFileSync('drizzle/'+filename,'utf8'));sql.prepare('INSERT INTO migrations VALUES(?)').run(filename);sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}
 }
}
function statement(query,args=[]){
 const st=sql.prepare(query);
 return {bind:(...values)=>statement(query,values),first:()=>st.get(...args)||null,all:()=>({results:st.all(...args)}),run:()=>({meta:{changes:st.run(...args).changes}})};
}
const DB={prepare:statement,batch(stmts){sql.exec('BEGIN');try{const out=stmts.map(s=>s.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}}};
function mediaPath(key){if(!/^[\w-]+$/.test(key))throw Error('Invalid key');return '.local/media/'+key}
function multipart(key,uploadId){
 if(!/^[a-f0-9-]+$/i.test(uploadId))throw Error('Invalid upload ID');
 const folder=mediaPath(key)+'-'+uploadId;
 const partPath=number=>folder+'/'+number;
 return {
  uploadId,
  async uploadPart(number,bytes){
   const {createHash}=await import('node:crypto');
   await fs.promises.writeFile(partPath(number),bytes);
   return {partNumber:number,etag:createHash('sha256').update(bytes).digest('hex')};
  },
  async complete(parts){
   const dest=mediaPath(key),staging=dest+'.pending';
   await fs.promises.writeFile(staging,new Uint8Array());
   for(const part of parts)await fs.promises.appendFile(staging,await fs.promises.readFile(partPath(part.partNumber)));
   await fs.promises.rename(staging,dest);
   await this.abort();
  },
  async abort(){await fs.promises.rm(folder,{force:true,recursive:true});}
 };
}
const FILES={
 async put(k,body){await fs.promises.writeFile(mediaPath(k),Readable.fromWeb(body));},
 async delete(k){await fs.promises.rm(mediaPath(k),{force:true});},
 async head(k){try{return {size:(await fs.promises.stat(mediaPath(k))).size};}catch{return null;}},
 async get(k,opts={}){
  const p=mediaPath(k);if(!fs.existsSync(p))return null;
  const range=opts.range;
  const stream=()=>fs.createReadStream(p,range?{start:range.offset,end:range.offset+range.length-1}:{});
  return {body:Readable.toWeb(stream()),arrayBuffer:async()=>new Response(Readable.toWeb(stream())).arrayBuffer()};
 },
 async createMultipartUpload(k){
  const upload= multipart(k,crypto.randomUUID());
  await fs.promises.mkdir(mediaPath(k)+'-'+upload.uploadId);
  return upload;
 },
 resumeMultipartUpload:multipart
};
const port=Number(process.env.PORT||4177);
createServer(async(req,res)=>{
 try{const url=new URL(req.url,'http://'+(req.headers.host||'localhost'));
 const request=new Request(url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});
 const r=await worker.fetch(request,{...process.env,DB,FILES},{waitUntil(task){void task.catch(()=>console.error('Background task failed'));}});
 res.writeHead(r.status,Object.fromEntries(r.headers));if(r.body)Readable.fromWeb(r.body).pipe(res);else res.end();
 }catch(e){console.error(e.message);if(!res.headersSent)res.writeHead(500);res.end()}
}).listen(port,process.env.HOST||'127.0.0.1',()=>console.log('EchoClass http://localhost:'+port));

