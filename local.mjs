import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {Readable} from 'node:stream';
import worker from './dist/server/index.js';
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
const FILES={async put(k,body){await fs.promises.writeFile(mediaPath(k),Readable.fromWeb(body))},async delete(k){await fs.promises.rm(mediaPath(k),{force:true})},async get(k,opts={}){const p=mediaPath(k);if(!fs.existsSync(p))return null;const range=opts.range;return {body:Readable.toWeb(fs.createReadStream(p,range?{start:range.offset,end:range.offset+range.length-1}:{})),arrayBuffer:async()=>new Response(Readable.toWeb(fs.createReadStream(p))).arrayBuffer()}}};
const port=Number(process.env.PORT||4177);
createServer(async(req,res)=>{
 try{const url=new URL(req.url,'http://'+(req.headers.host||'localhost'));
 const request=new Request(url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});
 const r=await worker.fetch(request,{...process.env,DB,FILES});res.writeHead(r.status,Object.fromEntries(r.headers));if(r.body)Readable.fromWeb(r.body).pipe(res);else res.end();
 }catch(e){console.error(e.message);if(!res.headersSent)res.writeHead(500);res.end()}
}).listen(port,process.env.HOST||'127.0.0.1',()=>console.log('EchoClass http://localhost:'+port));

