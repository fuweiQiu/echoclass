import fs from 'node:fs';
import crypto from 'node:crypto';
import {build} from 'esbuild';
import QRCode from 'qrcode';
fs.mkdirSync('.local',{recursive:true});
const secretPath='.local/admin-setup-code.txt';
if(!fs.existsSync(secretPath))fs.writeFileSync(secretPath,crypto.randomBytes(32).toString('base64url'),{mode:0o600});
const hash=crypto.createHash('sha256').update(fs.readFileSync(secretPath,'utf8').trim()).digest('hex');
const assets={};
const moreDemos=JSON.parse(fs.readFileSync('demo/demo-lessons.json','utf8'));
const demoData=JSON.parse(fs.readFileSync('demo/demo-segments.json','utf8'));
const introData=JSON.parse(fs.readFileSync('demo/intro-segments.json','utf8'));
const introVideos=JSON.parse(fs.readFileSync('demo/intro-lessons.json','utf8')).map(({id,courseId,title})=>({
 id,courseId,title,url:'/intro-media/'+id+'.mp4',captions:'/intro-media/'+id+'.vtt',segments:introData[id]
}));
for(const lesson of moreDemos){
 const key='/'+lesson.id+'.mp4';
 assets[key]={type:'video/mp4',binary:true,data:fs.readFileSync('demo'+key,'base64')};
}
const demos=[
 {id:'demo',title:'資料庫入門：主鍵與外鍵',description:'從學生名單與選課紀錄，認識主鍵、外鍵與參照完整性。',videoTitle:'主鍵與外鍵',segments:JSON.parse(fs.readFileSync('demo/segments.json','utf8'))},
 ...moreDemos.map(({id,title,description,videoTitle})=>({id,title,description,videoTitle,segments:demoData[id]}))
];
for(const [name,type] of Object.entries({'index.html':'text/html; charset=utf-8','student.js':'text/javascript; charset=utf-8','teacher-ui.js':'text/javascript; charset=utf-8','styles.css':'text/css; charset=utf-8','demo.mp4':'video/mp4','icon-192.png':'image/png','icon-512.png':'image/png','browser-transcribe.js':'text/javascript; charset=utf-8','video-workbench.js':'text/javascript; charset=utf-8','learning-ui.js':'text/javascript; charset=utf-8','engagement-ui.js':'text/javascript; charset=utf-8','short-ui.js':'text/javascript; charset=utf-8','reports-ui.js':'text/javascript; charset=utf-8','quiz-ui.js':'text/javascript; charset=utf-8','feedback-ui.js':'text/javascript; charset=utf-8','learning-map-ui.js':'text/javascript; charset=utf-8'})){
 const source=name==='demo.mp4'?'demo/'+name:'src/web/'+name;
 if(name==='browser-transcribe.js'&&!fs.existsSync(source))continue;
 const binary=type.startsWith('video/')||type.startsWith('image/');
 let data=fs.readFileSync(source,binary?'base64':'utf8');
 if(name==='index.html') data=data.replace('</head>','<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png"></head>').replace('</body>','<script src="/install.js"></script></body>');
 assets['/'+name]={data,type,binary};
}
const add=(url,type,data)=>assets[url]={type,data};
add('/privacy-ui.js','text/javascript; charset=utf-8',fs.readFileSync('src/web/privacy-ui.js','utf8'));
for(const lesson of introVideos){
 assets[lesson.url]={type:'video/mp4',binary:true,data:fs.readFileSync('demo'+lesson.url,'base64')};
 const time=seconds=>new Date(Math.round(seconds*1000)).toISOString().slice(11,23);
 const cues=lesson.segments.map(({start,end,text})=>time(start)+' --> '+time(end)+'\n'+
   text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'));
 add(lesson.captions,'text/vtt; charset=utf-8','WEBVTT\n\n'+cues.join('\n\n')+'\n');
}
add('/classroom-outline.js','text/javascript; charset=utf-8',fs.readFileSync('src/shared/classroom-outline.js','utf8'));
add('/classroom-graph.js','text/javascript; charset=utf-8',fs.readFileSync('src/web/classroom-graph.js','utf8'));
add('/manifest.webmanifest','application/manifest+json',JSON.stringify({id:'/',name:'回課 EchoClass',short_name:'回課',lang:'zh-Hant',start_url:'/',display:'standalone',theme_color:'#263c37',background_color:'#f7f9f6',icons:[192,512].map(size=>({src:'/icon-'+size+'.png',sizes:size+'x'+size,type:'image/png'}))}));
add('/install.js','text/javascript',"if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});");
add('/sw.js','text/javascript',"self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));");
const decoder=await build({entryPoints:['src/web/media-decoder.mjs'],bundle:true,format:'esm',platform:'browser',write:false,minify:true});
add('/media-decoder.js','text/javascript; charset=utf-8',decoder.outputFiles[0].text);
const qr=await build({stdin:{contents:"export {toCanvas} from 'qrcode';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',write:false,minify:true});
add('/line-qr.js','text/javascript; charset=utf-8',qr.outputFiles[0].text);
const site=process.env.SITE_ORIGIN||'https://echoclass-study-1217.qiu1013.chatgpt.site';
await QRCode.toFile('demo/class-qr.png',site,{width:640,margin:4});
assets['/class-qr.png']={type:'image/png',binary:true,data:fs.readFileSync('demo/class-qr.png','base64')};
fs.writeFileSync('src/server/generated.mjs','export const assets='+JSON.stringify(assets)+';\nexport const demos='+JSON.stringify(demos)+';\nexport const introVideos='+JSON.stringify(introVideos)+';\nexport const bootstrapHash='+JSON.stringify(hash)+';\n');
// The teacher module loads account handling, which imports the generated setup hash.
const [{baseSchema},{extraSchema},{lineSchema}]=await Promise.all([
 import('../src/server/schema.mjs'),
 import('../src/server/teacher.mjs'),
 import('../src/server/ai.mjs')
]);
const schema=[baseSchema,extraSchema,lineSchema].join('\n').split(';').map(s=>s.trim()).filter(Boolean).join(';\n--> statement-breakpoint\n')+';\n';
fs.mkdirSync('drizzle/meta',{recursive:true});
fs.writeFileSync('drizzle/0000_classroom.sql',schema);
fs.writeFileSync('drizzle/meta/_journal.json',JSON.stringify({version:'7',dialect:'sqlite',entries:[{idx:0,version:'6',when:1796803200000,tag:'0000_classroom',breakpoints:true},{idx:1,version:'6',when:1796860800000,tag:'0001_accounts',breakpoints:true},{idx:2,version:'6',when:1796864400000,tag:'0002_course_lifecycle',breakpoints:true},{idx:3,version:'6',when:1796868000000,tag:'0003_video_batches',breakpoints:true},{idx:4,version:'6',when:1796871600000,tag:'0004_learning',breakpoints:true},{idx:5,version:'6',when:1796875200000,tag:'0005_evidence',breakpoints:true},{idx:6,version:'6',when:1796878800000,tag:'0006_engagement',breakpoints:true},{idx:7,version:'6',when:1796882400000,tag:'0007_short_studio_reports',breakpoints:true},{idx:8,version:'6',when:1796886000000,tag:'0008_operational_parity',breakpoints:true},{idx:9,version:'6',when:1796890000000,tag:'0009_semantic_qa',breakpoints:true},{idx:10,version:'6',when:1796893600000,tag:'0010_course_quizzes',breakpoints:true},{idx:11,version:'6',when:1796897200000,tag:'0011_video_quizzes',breakpoints:true},{idx:12,version:'6',when:1796900800000,tag:'0012_course_feedback_maps',breakpoints:true},{idx:13,version:'6',when:1796904400000,tag:'0013_course_owners_account_activation',breakpoints:true},{idx:14,version:'6',when:1797476400000,tag:'0014_privacy_requests',breakpoints:true}]}));
fs.mkdirSync('dist/.openai',{recursive:true});
fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
await build({entryPoints:['src/server/worker.mjs'],bundle:true,format:'esm',platform:'browser',outfile:'dist/server/index.js'});

