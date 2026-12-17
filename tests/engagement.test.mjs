import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import worker from '../dist/server/index.js';
import {credential} from '../src/server/accounts.mjs';

const origin='https://classroom.example.test';
const password='Integration-1234';
const secret='mock-line-channel';
const accounts={
  student:'student@example.test',second:'second@example.test',teacher:'teacher@example.test',
  stranger:'stranger@example.test',admin:'staff@example.test',disabled:'disabled@example.test'
};
function addPublishedShort(db,id,course='course-2',at='2026-01-01 00:00:00'){
  const script=randomUUID();
  db.prepare(`INSERT INTO shorts(id,course_id,title,script,sources,script_state,active_version,owner_id)
    VALUES(?,?,?,'','[]','approved',1,'teacher')`).run(script,course,'複習 '+id.slice(0,4));
  db.prepare(`INSERT INTO short_assets(id,short_id,script_version,uploader_id,title,description,mime,size,fingerprint,synthetic,status,youtube_id,playable,checked_at,published_at)
    VALUES(?,?,1,'teacher',?,'','video/mp4',10,'fixture',0,'published','fake-video1',1,?,?)`).run(id,script,'成品',Date.now(),at);
  db.prepare("INSERT INTO short_asset_reviews(asset_id,decision,reason,actor_id) VALUES(?,'approve','','teacher')").run(id);
}

async function classroom(t,beforeVideoQuizMigration,app=worker){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const migration=new URL('../drizzle/',import.meta.url);
  const files=readdirSync(migration).filter(file=>file.endsWith('.sql')).sort();
  for(const file of files.filter(file=>file<'0008_operational_parity.sql'))db.exec(readFileSync(new URL(file,migration),'utf8'));
  const hash=await credential(password);
  for(const [id,email] of Object.entries(accounts)){
    const role=id==='admin'?'admin':['teacher','stranger'].includes(id)?'teacher':'student';
    db.prepare('INSERT INTO users(id,email,name,role,password,disabled) VALUES(?,?,?,?,?,?)').run(id,email,id,role,hash,id==='disabled'?1:0);
  }
  for(let n=1;n<=7;n++){
    const id='course-'+n;
    db.prepare('INSERT INTO courses(id,title,description,teacher_id,published) VALUES(?,?,?,?,?)').run(id,'課程 '+n,'',n===7?'stranger':'teacher',n===6?0:1);
    if(n!==7)db.prepare('INSERT INTO enrollments(user_id,course_id) VALUES(?,?)').run('student',id);
    if(n!==1){
      db.prepare("INSERT INTO videos(id,course_id,title,url) VALUES(?,?,?,?)").run('vid-'+n,id,'教材 '+n,'/demo.mp4');
      db.prepare('INSERT INTO segments VALUES(?,?,?,?,?)').run('segment-'+n,'vid-'+n,23,41,'中位數是把資料排序後位在中間的數值。');
    }
  }
  db.prepare("INSERT INTO questions(id,user_id,course_id,question,answer,sources) VALUES('legacy-q','student','course-2','中位數','教材',?)")
    .run(JSON.stringify([{video_id:'vid-2'}]));
  for(const file of files.filter(file=>file>='0008_operational_parity.sql')){
    if(file==='0011_video_quizzes.sql')beforeVideoQuizMigration?.(db);
    db.exec(readFileSync(new URL(file,migration),'utf8'));
  }
  function statement(query,args=[]){
    const sql=db.prepare(query);
    return {bind:(...values)=>statement(query,values),first:()=>sql.get(...args)??null,
      all:()=>({results:sql.all(...args)}),run:()=>({meta:{changes:sql.run(...args).changes}})};
  }
  const DB={prepare:statement,batch(stmts){
    db.exec('BEGIN');
    try{const results=stmts.map(stmt=>stmt.run());db.exec('COMMIT');return results;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }};
  const objects=new Map(),uploads=new Map();
  function upload(id,uploadId){
    const parts=uploads.get(uploadId);
    return {uploadId,async uploadPart(n,bytes){parts.set(n,bytes);return {partNumber:n,etag:'etag-'+n};},
      async complete(list){objects.set(id,new Blob(list.map(p=>parts.get(p.partNumber))));uploads.delete(uploadId);},
      async abort(){uploads.delete(uploadId);}};
  }
  const FILES={
    async put(id,body){objects.set(id,await new Response(body).blob());},
    async get(id,options){let object=objects.get(id);if(!object)return null;
      if(options?.range){const {offset,length}=options.range;object=object.slice(offset,offset+length);}
      return {body:object.stream(),arrayBuffer:()=>object.arrayBuffer()};
    },
    async delete(id){objects.delete(id);},
    async head(id){return objects.has(id)?{size:objects.get(id).size}:null;},
    async createMultipartUpload(id){const key=randomUUID();uploads.set(key,new Map());return upload(id,key);},
    resumeMultipartUpload:upload
  };
  const env={DB,FILES,LINE_CHANNEL_SECRET:secret,LINE_CHANNEL_ACCESS_TOKEN:'test-token',LINE_BOT_ID:'@mock'};
  async function request(path,{user,body,raw,method=body===undefined&&raw===undefined?'GET':'POST',headers,ctx}={}){
    const session=user?(await user)?.cookie:'';
    const response=await app.fetch(new Request(origin+path,{method,
      headers:{...(session?{cookie:session}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:raw!==undefined?{body:raw}:{})}),env,ctx);
    const contentType=response.headers.get('content-type')??'';
    return {status:response.status,data:contentType.includes('application/json')?await response.json():new Uint8Array(await response.arrayBuffer()),
      headers:response.headers,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function signIn(id){
    const role=id==='admin'?'admin':['teacher','stranger'].includes(id)?'teacher':'student';
    const response=await request('/api/'+(role==='admin'?'admin/':'')+'login',{body:{email:accounts[id],role,password}});
    assert.equal(response.status,200,JSON.stringify(response.data));
    return response;
  }
  return {db,env,request,signIn};
}

test('LINE verifies signatures, guards a four-course picker, preserves scope and shares the web quota',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const student=await signIn('student'), second=await signIn('second');
  const calls=[],waiting=[];
  const liveFetch=globalThis.fetch;
  let failReply=false;
  globalThis.fetch=async (url,options)=>{
    if(url==='https://api.line.me/v2/bot/message/push'){
      waiting.push({payload:JSON.parse(options.body),key:options.headers['X-Line-Retry-Key']});
      return new Response(null,{status:200});
    }
    assert.equal(url,'https://api.line.me/v2/bot/message/reply');
    const messages=JSON.parse(options.body).messages;
    calls.push(messages);
    return new Response(null,{status:failReply?503:200});
  };
  t.after(()=>{globalThis.fetch=liveFetch;});
  const event=(text,id=randomUUID())=>({source:{type:'user',userId:'line-user'},replyToken:'reply-token',webhookEventId:id,
    ...(typeof text==='string'?{type:'message',message:{id,type:'text',text}}:{type:'postback',postback:{data:text.data}})});
  async function send(event,signed=true){
    const before=calls.length;
    const body={events:[event]};
    const signature=createHmac('sha256',signed?secret:'other').update(JSON.stringify(body)).digest('base64');
    const result=await request('/api/line-webhook',{body,headers:{'x-line-signature':signature}});
    return {...result,message:calls[before]?.[0]};
  }
  assert.equal((await send(event('切換課程'),false)).status,401);
  assert.equal((await request('/api/line-bind',{user:student,body:{course_id:'course-7'}})).status,403);
  const link=(await request('/api/line-bind',{user:student,body:{course_id:'course-2'}})).data;
  assert.match(link.launchUrl,/oaMessage\/%40mock/);
  assert.match(link.launchUrl,new RegExp(link.code+'$'));
  assert.equal(link.expiresIn,600);
  assert.match((await send(event(link.code))).message.text,/已選擇.*課程 2/);
  assert.match((await send(event(link.code))).message.text,/已使用或過期/);
  assert.equal((await request('/api/line-bind',{user:student})).data.courseTitle,'課程 2');

  const picker=(await send(event('切換課程'))).message;
  assert.equal(picker.template.columns.length,4);
  const next=picker.quickReply.items.find(item=>item.action.label==='下一頁').action;
  const fifth=(await send(event(next))).message;
  assert.deepEqual(fifth.template.columns.map(c=>c.title),['課程 5']);
  assert.match((await send(event('中位數是什麼？'))).message.text,/先點選/);
  assert.match((await send(event(picker.template.columns[0].actions[0]))).message.text,/沒有可觀看的影片/);
  const revokeChoice=picker.template.columns[1].actions[0];
  db.prepare("DELETE FROM enrollments WHERE user_id='student' AND course_id='course-3'").run();
  assert.match((await send(event(picker.template.columns[2].actions[0]))).message.text,/權限已變更/);
  assert.match((await send(event(revokeChoice))).message.text,/已選擇.*課程 2/);
  assert.match((await send(event(revokeChoice))).message.text,/已失效/);

  const question=event('中位數是什麼？');
  failReply=true;
  assert.equal((await send(question)).status,502);
  failReply=false;
  const answer=(await send(question)).message.text;
  assert.match(answer,/中位數/);
  assert.match(answer,/video=vid-2&t=23/);
  assert.equal((await send(question)).message,undefined);
  assert.equal(waiting.length,1);
  assert.deepEqual(waiting[0].payload,{to:'line-user',messages:[{type:'text',text:'正在生成回應，請稍候。'}]});
  assert.match(waiting[0].key,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(db.prepare("SELECT count(*) n FROM questions WHERE id LIKE 'line-%'").get().n,1);
  env.DAILY_QUESTION_LIMIT='1';
  assert.equal((await request('/api/ask',{user:student,body:{course_id:'course-2',question:'中位數是什麼？'}})).status,429);
  db.prepare("DELETE FROM enrollments WHERE user_id='student' AND course_id='course-2'").run();
  assert.equal(db.prepare("SELECT context_id FROM line_links WHERE user_id='student'").get().context_id,null);
  assert.match((await send(event('那它的定義呢？'))).message.text,/切換課程/);

  const secondCode=(await request('/api/line-bind',{user:second,body:{}})).data.code;
  assert.match((await send(event(secondCode))).message.text,/綁定成功/);
  assert.equal((await request('/api/line-bind',{user:student})).data.linked,false);
  assert.equal((await request('/api/line-bind',{user:second,method:'DELETE'})).status,200);
  assert.equal((await request('/api/line-bind',{user:second})).data.linked,false);
});

test('LINE acknowledges a question before generation and sends an explicit failure after the waiting notice',{timeout:2500},async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const student=await signIn('student');
  const {code}=(await request('/api/line-bind',{user:student,body:{course_id:'course-2'}})).data;
  const calls=[],liveFetch=globalThis.fetch;
  const generation=Promise.withResolvers(),started=Promise.withResolvers();
  let waitingLimited=false;
  globalThis.fetch=async(url,options)=>{
    if(url.startsWith('https://generativelanguage.googleapis.com/')){
      started.resolve();
      await generation.promise;
      return new Response(null,{status:503});
    }
    const path=new URL(url).pathname;
    calls.push({path,body:JSON.parse(options.body)});
    return new Response(null,{status:waitingLimited&&path.endsWith('/push')?429:200});
  };
  t.after(()=>{generation.resolve();globalThis.fetch=liveFetch;});
  const send=(text,id,ctx)=>{
    const body={events:[{webhookEventId:id,type:'message',source:{type:'user',userId:'line-user'},
      replyToken:'token-'+id,message:{id,type:'text',text}}]};
    const signature=createHmac('sha256',secret).update(JSON.stringify(body)).digest('base64');
    return request('/api/line-webhook',{body,headers:{'x-line-signature':signature},ctx});
  };
  assert.equal((await send(code,'bind')).data.ok,true);
  assert.match(calls.shift().body.messages[0].text,/綁定成功/);
  env.GEMINI_API_KEY='mock-gemini';
  let background;
  const ctx={waitUntil(task){background=task;}};
  const question='中位數要怎麼算？';
  assert.equal((await send(question,'failure',ctx)).status,200);
  assert.ok(background);
  await started.promise;
  assert.deepEqual(calls.map(call=>call.path),['/v2/bot/message/push']);
  assert.equal(calls[0].body.messages[0].text,'正在生成回應，請稍候。');
  generation.resolve();
  await background;
  assert.equal(calls[1].path,'/v2/bot/message/reply');
  assert.match(calls[1].body.messages[0].text,/回答失敗/);
  assert.equal(db.prepare("SELECT count(*) n FROM questions WHERE id='line-failure'").get().n,0);
  assert.equal((await send(question,'failure',ctx)).status,200);
  await background;
  assert.equal(calls.length,2);

  waitingLimited=true;
  delete env.GEMINI_API_KEY;
  assert.equal((await send(question,'loading',ctx)).status,200);
  await background;
  assert.deepEqual(calls.slice(2).map(call=>call.path),[
    '/v2/bot/message/push','/v2/bot/chat/loading/start','/v2/bot/message/reply'
  ]);
  assert.equal(calls[3].body.chatId,'line-user');
  assert.match(calls[4].body.messages[0].text,/video=vid-2&t=23/);
});

test('notices target the right users and save read state per account',async t=>{
  const {db,request,signIn}=await classroom(t);
  const student=await signIn('student'),second=await signIn('second'),teacher=await signIn('teacher'),admin=await signIn('admin');
  const announcement={action:'publish',title:'保養通知',body:'週末維護',urgent:true};
  assert.equal((await request('/api/notices',{user:student,body:announcement})).status,403);
  const sent=await request('/api/notices',{user:admin,body:announcement});
  assert.equal(sent.status,201);
  assert.equal(sent.data.recipients,2);
  const get=user=>request('/api/notices',{user});
  const studentNotices=await get(student);
  assert.equal(studentNotices.data.items.find(x=>x.id===sent.data.id).urgent,1);
  assert.ok(studentNotices.data.unread>1);
  assert.equal((await get(second)).data.unread,1);
  assert.ok(!(await get(teacher)).data.items.some(x=>x.id===sent.data.id));
  await request('/api/notices',{user:student,body:{action:'read',id:sent.data.id}});
  assert.equal((await get(student)).data.unread,studentNotices.data.unread-1);
  assert.equal((await get(second)).data.unread,1);
  await request('/api/notices',{user:student,body:{action:'read-all'}});
  assert.equal((await request('/api/me',{user:student})).data.unread,0);

  db.prepare("INSERT INTO shorts(id,course_id,title,script,sources,status,owner_id) VALUES('short-review','course-2','複習','提要','[]','pending','teacher')").run();
  const review=await request('/api/manage/review',{user:admin,body:{course_id:'course-2',id:'short-review',action:'reject',reason:'補上時間碼'}});
  assert.equal(review.status,200);
  const notices=(await get(teacher)).data.items.filter(x=>x.target_id==='short-review');
  assert.equal(notices.length,1);
  assert.match(notices[0].body,/補上時間碼/);
  assert.ok(!(await get(student)).data.items.some(x=>x.target_id==='short-review'));

  for(let i=0;i<21;i++)await request('/api/notices',{user:admin,body:{...announcement,title:'公告 '+i}});
  const page=await get(second);
  assert.equal(page.data.items.length,20);
  const last=await request('/api/notices?before='+page.data.next,{user:second});
  assert.equal(last.data.items.length,2);
  assert.ok(!page.data.items.some(x=>last.data.items.some(y=>y.id===x.id)));
});

test('dashboard data and account changes respect role boundaries and preserve deleted course activity',async t=>{
  const {db,request,signIn}=await classroom(t);
  const student=await signIn('student'),teacher=await signIn('teacher'),admin=await signIn('admin');
  assert.equal((await request('/api/dashboard')).status,401);
  assert.equal((await request('/api/dashboard/users',{user:teacher})).status,403);
  const view=randomUUID();
  const report={course_id:'course-2',video_id:'vid-2',view_id:view};
  assert.equal((await request('/api/progress',{user:student,body:{...report,event:'open'}})).status,200);
  assert.equal((await request('/api/progress',{user:student,body:{...report,event:'tick',position:23,duration:100,ranges:[[0,23]]}})).status,200);
  const learner=(await request('/api/dashboard',{user:student})).data;
  assert.equal(learner.role,'student');
  assert.equal(learner.resume.video_id,'vid-2');
  assert.equal(learner.resume.position,23);
  assert.equal(learner.stats.questions,1);
  assert.equal(learner.courses.length,5);

  const work=(await request('/api/dashboard',{user:teacher})).data;
  assert.equal(work.role,'teacher');
  assert.equal(work.stats.courses,6);
  assert.equal(work.references[0].id,'vid-2');
  assert.ok(work.uploads.every(upload=>upload.course_id!=='course-7'));

  const shortView={id:randomUUID(),view:randomUUID()};
  addPublishedShort(db,shortView.id);
  assert.equal((await request('/api/short-view',{user:student,body:shortView})).status,200);
  assert.equal((await request('/api/short-view',{user:student,body:shortView})).status,200);
  const userList=await request('/api/dashboard/users?q=student%40',{user:admin});
  assert.equal(userList.data.items[0].email,accounts.student);
  assert.equal(userList.data.items.length,1);

  const adminData=(await request('/api/dashboard',{user:admin})).data;
  assert.equal(adminData.role,'admin');
  assert.equal(adminData.usage.find(x=>x.kind==='short_view').total,1);
  assert.equal(adminData.usage.find(x=>x.kind==='video_open').total,1);
  assert.ok(adminData.services.some(x=>x.name==='資料庫'));
  await request('/api/manage/delete-course',{user:admin,body:{course_id:'course-2',confirmation:'課程 2'}});
  const archive=(await request('/api/dashboard',{user:admin})).data;
  assert.ok(archive.events.some(x=>x.course_title==='課程 2'&&x.kind==='question'));

  const edit={id:'student',name:'更新學生姓名',role:'student',disabled:true,daily_question_limit:3};
  assert.equal((await request('/api/dashboard/users',{user:admin,body:edit})).status,200);
  assert.equal((await request('/api/dashboard',{user:student})).status,401);
  assert.equal(db.prepare("SELECT daily_question_limit FROM users WHERE id='student'").get().daily_question_limit,3);
  assert.equal((await request('/api/dashboard/users',{user:admin,body:{...edit,id:'admin',role:'admin'}})).status,409);
});

test('short studio freezes real evidence, versions reviews, resumes upload, and gates the student wall on YouTube',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const student=await signIn('student'),teacher=await signIn('teacher'),second=await signIn('second'),admin=await signIn('admin');
  const studio='/api/short-studio',course='course-2';
  const change=(body,user=teacher)=>request(studio,{user,body:{course_id:course,...body}});
  const load=async()=> (await request(studio+'?course='+course,{user:teacher})).data;
  assert.equal((await change({action:'auto'},student)).status,403);
  env.SHORTS_ENABLED='false';
  assert.equal((await change({action:'auto'})).status,404);
  delete env.SHORTS_ENABLED;
  const share=()=>request('/api/question-sharing',{user:student,body:{id:'legacy-q',course_id:course,shared:true}});
  assert.equal((await share()).status,200);
  const chosen=await change({action:'freeze',question:'中位數'});
  assert.equal(chosen.status,201,JSON.stringify(chosen.data));
  const script=chosen.data.id;
  assert.equal((await load()).scripts[0].script_state,'frozen');
  assert.equal((await load()).topics[0].people,1);
  db.prepare("UPDATE segments SET text='本段文字已更新' WHERE id='segment-2'").run();

  const actualFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=actualFetch;});
  let badAttempts=0;
  env.GEMINI_API_KEY='fake-key';
  globalThis.fetch=async()=>{
    badAttempts++;
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{"scenes":[{"evidence":52,"quote":"教材外文字","visual":"title"}]}'}]}}]});
  };
  const act=(action,revision,extra)=>change({action,revision,script_id:script,...extra});
  assert.equal((await act('generate',0)).status,503);
  assert.equal(badAttempts,2);
  delete env.GEMINI_API_KEY;
  assert.equal((await act('generate',0)).data.version,1);
  assert.equal((await act('changes',1,{feedback:'保留中位數原句'})).status,200);
  assert.equal((await act('generate',2)).data.version,2);
  assert.equal((await act('approve',2)).status,409);
  assert.equal((await act('approve',3)).status,200);
  const dossier=(await load()).scripts.find(s=>s.id===script);
  assert.equal(dossier.versions.length,2);
  assert.equal(dossier.reviews.length,2);
  assert.match(dossier.versions[0].storyboard[0].quote,/中位數/);
  assert.doesNotMatch(dossier.versions[0].storyboard[0].quote,/本段文字已更新/);

  async function upload(scriptId,version=2){
    const bytes=Uint8Array.of(1,2,3,4,5);
    const fingerprint=createHash('sha256').update(createHash('sha256').update(bytes).digest()).digest('hex');
    const id=randomUUID(),body={action:'asset',script_id:scriptId,id,version,mime:'video/mp4',size:5,
      fingerprint,title:'複習成品',description:'測試',synthetic:true,consent:true,disclosure:true};
    assert.equal((await change({...body,consent:false})).status,400);
    assert.equal((await change(body)).status,201);
    const path='/api/short-assets/'+id+'/';
    const asset=(action,body={},user=teacher)=>request(path+action,{user,body});
    assert.equal((await asset('resume',{fingerprint:'b'.repeat(64),size:5})).status,409);
    assert.deepEqual((await asset('resume',{fingerprint,size:5})).data.numbers,[]);
    assert.equal((await request(path+'part/1',{user:teacher,method:'PUT',raw:bytes})).status,200);
    assert.deepEqual((await asset('resume',{fingerprint,size:5})).data.numbers,[1]);
    assert.equal((await asset('complete')).data.status,'queued');
    assert.equal((await request(path+'preview',{user:student})).status,403);
    const preview=await request(path+'preview',{user:teacher,headers:{range:'bytes=1-3'}});
    assert.equal(preview.status,206);
    assert.deepEqual([...preview.data],[2,3,4]);
    return {id,asset};
  }
  const uploaded=await upload(script);
  assert.equal((await uploaded.asset('sync')).status,503);
  assert.equal((await uploaded.asset('decision',{version:2,decision:'approve'},admin)).data.status,'approved');
  assert.equal((await request('/api/shorts',{user:student})).data.items.length,0);

  Object.assign(env,{YOUTUBE_CLIENT_ID:'fake',YOUTUBE_CLIENT_SECRET:'fake',YOUTUBE_REFRESH_TOKEN:'fake'});
  let ready=false,failed=true,sessionCount=0,channelVideo='fake-video1',hidden=false;
  const youtubeStatus=()=>({privacyStatus:hidden?'private':'unlisted',uploadStatus:ready?'processed':'uploaded',embeddable:true});
  globalThis.fetch=async(input,options={})=>{
    const url=new URL(input);
    if(url.host==='oauth2.googleapis.com')return Response.json({access_token:'mock',expires_in:3600});
    if(url.pathname.startsWith('/upload/')){
      if(options.method==='POST'){
        sessionCount++;
        const data=JSON.parse(options.body);
        assert.equal(data.status.privacyStatus,'unlisted');
        assert.equal(data.status.containsSyntheticMedia,true);
        return new Response(null,{headers:{location:'https://www.googleapis.com/upload-session/'+sessionCount}});
      }
    }
    if(url.pathname.startsWith('/upload-session/')){
      if(failed){failed=false;return new Response(null,{status:503});}
      return Response.json({id:channelVideo,status:youtubeStatus()});
    }
    if(url.pathname.endsWith('/videos')){
      if(options.method==='PUT'){
        assert.equal(JSON.parse(options.body).status.privacyStatus,'private');
        hidden=true;return Response.json({id:channelVideo});
      }
      return Response.json({items:[{id:channelVideo,status:youtubeStatus(),processingDetails:{processingStatus:ready?'succeeded':'processing'}}]});
    }
    throw Error('Unexpected mock request '+url.pathname);
  };
  assert.equal((await uploaded.asset('sync')).status,502);
  assert.equal((await uploaded.asset('sync',{retry:true})).data.status,'processing');
  assert.equal(sessionCount,1);
  assert.equal((await request('/api/shorts',{user:student})).data.items.length,0);
  ready=true;
  assert.equal((await uploaded.asset('sync')).data.status,'published');
  assert.equal((await uploaded.asset('decision',{version:2,decision:'reject',reason:'重做'})).status,409);
  assert.deepEqual((await request('/api/shorts',{user:student})).data.items.map(clip=>clip.id),[uploaded.id]);
  assert.deepEqual((await request('/api/shorts',{user:second})).data.items,[]);
  assert.equal((await request('/api/shorts/'+uploaded.id,{user:second})).status,404);
  assert.equal((await request('/api/shorts?cursor=invalid',{user:student})).status,400);

  for(let n=0;n<13;n++)addPublishedShort(db,randomUUID());
  const firstPage=(await request('/api/shorts',{user:student})).data;
  const secondPage=(await request('/api/shorts?cursor='+firstPage.next,{user:student})).data;
  assert.equal(firstPage.items.length,12);
  assert.equal(secondPage.items.length,2);
  assert.equal(new Set([...firstPage.items,...secondPage.items].map(x=>x.id)).size,14);
  db.prepare('UPDATE short_assets SET checked_at=0 WHERE id=?').run(uploaded.id);
  hidden=true;
  assert.equal((await request('/api/shorts/'+uploaded.id,{user:student})).status,404);
  db.prepare("DELETE FROM enrollments WHERE user_id='student' AND course_id='course-2'").run();
  assert.equal((await request('/api/shorts',{user:student})).data.items.length,0);

  // A second, unapproved asset exercises rejection, the privacy update and targeted notification.
  hidden=false;channelVideo='fake-video2';
  db.prepare("UPDATE segments SET text='中位數是排序後中間的數值。' WHERE id='segment-2'").run();
  db.prepare("INSERT INTO enrollments VALUES('student','course-2')").run();
  assert.equal((await share()).status,200);
  const another=(await change({action:'auto'})).data.id;
  assert.equal((await change({action:'generate',script_id:another,revision:0})).status,200);
  assert.equal((await change({action:'approve',script_id:another,revision:1})).status,200);
  const rejected=await upload(another,1);
  assert.equal((await rejected.asset('sync')).data.status,'pending');
  assert.equal((await rejected.asset('decision',{version:1,decision:'reject',reason:'補上片尾字幕'},admin)).data.status,'returned');
  assert.equal(hidden,true);
  const notices=(await request('/api/notices',{user:teacher})).data.items;
  assert.ok(notices.some(notice=>notice.target_id===another&&notice.body.includes('補上片尾字幕')));
});

test('reports accept three private screenshots, filter and version updates',async t=>{
  const {request,signIn}=await classroom(t);
  const student=await signIn('student'),other=await signIn('second'),admin=await signIn('admin'),teacher=await signIn('teacher');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==','base64');
  const requestID=randomUUID();
  function payload(images){
    const form=new FormData();
    form.set('category','course');form.set('impact','blocking');form.set('description','影片沒有載入。');form.set('id',requestID);
    for(const image of images)form.append('image',new Blob([image],{type:'image/png'}),'screenshot.png');
    return form;
  }
  const post=(images,user=student)=>request('/api/reports',{user,raw:payload(images)});
  assert.equal((await post([png,png,png,png])).status,413);
  assert.equal((await post([Buffer.from('<svg>')])).status,415);
  assert.equal((await post([png],admin)).status,403);
  assert.equal((await post([png,png,png])).status,201);
  assert.equal((await post([png,png,png])).status,200);
  const inbox=await request('/api/reports?status=open&category=course&impact=blocking',{user:admin});
  assert.equal(inbox.data.items.length,1);
  const item=inbox.data.items[0];
  assert.equal(item.images.length,3);
  const url='/api/reports/image/'+item.images[0].id;
  assert.equal((await request(url,{user:other})).status,404);
  assert.equal((await request(url,{user:teacher})).status,404);
  assert.equal((await request(url)).status,401);
  const attachment=await request(url,{user:admin});
  assert.equal(attachment.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(attachment.data,new Uint8Array(png));
  const change=(status,revision,user=admin)=>request('/api/reports/update',{user,body:{id:item.id,status,revision,note:'內部處理備註'}});
  assert.equal((await change('processing',0,student)).status,403);
  assert.equal((await change('processing',0)).status,200);
  assert.equal((await change('closed',0)).status,409);
  assert.equal((await change('resolved',1)).status,200);
  const studentView=(await request('/api/reports',{user:student})).data.items[0];
  assert.equal(studentView.status,'resolved');
  assert.equal(studentView.admin_note,null);
  assert.equal((await change('closed',2)).status,200);
  assert.equal((await request('/api/reports?status=resolved',{user:admin})).data.items.length,0);
});

test('only incorrect credentials count toward login lockout',async t=>{
  const {db,request,signIn}=await classroom(t);
  const login=(id,secret,role)=>request('/api/login',{body:{email:accounts[id],password:secret,role}});
  for(let i=0;i<4;i++)assert.equal((await login('student','wrong','student')).status,401);
  for(let i=0;i<6;i++){
    const denied=await login('student',password,'teacher');
    assert.equal(denied.status,403);
    assert.equal(denied.data.code,'LOGIN_ROLE_MISMATCH');
  }
  assert.equal((await login('student','wrong','student')).status,401);
  assert.equal((await signIn('student')).status,200);
  for(let i=0;i<6;i++)assert.equal((await login('disabled',password,'student')).data.code,'ACCOUNT_DISABLED');
  db.prepare("UPDATE users SET disabled=0 WHERE id='disabled'").run();
  assert.equal((await signIn('disabled')).status,200);
  for(let i=0;i<5;i++)assert.equal((await login('second','bad','student')).status,i===4?429:401);
  assert.equal((await login('second',password,'student')).status,429);
});

test('revoked registrations retain history, clear LINE scope, and can be reactivated',async t=>{
  const {db,request,signIn}=await classroom(t);
  const student=await signIn('student'),teacher=await signIn('teacher'),stranger=await signIn('stranger');
  const course='course-2';
  db.prepare("INSERT INTO line_links(line_id,user_id,course_id,context_id) VALUES('history-line','student',?,'old-context')").run(course);
  const revoke=()=>request('/api/manage/unenroll',{user:teacher,body:{course_id:course,user_id:'student'}});
  const history=user=>request('/api/manage/roster-history?course='+course,{user});
  assert.equal((await revoke()).status,200);
  assert.equal((await revoke()).status,409);
  assert.equal((await request('/api/course?id='+course,{user:student})).status,403);
  assert.equal(db.prepare("SELECT context_id FROM line_links WHERE user_id='student'").get().context_id,null);
  const first=(await history(teacher)).data.items[0];
  assert.equal(first.user_id,'student');
  assert.equal(first.assigned_at,null);
  assert.ok(first.revoked_at);
  assert.equal((await history(stranger)).status,403);
  assert.equal((await request('/api/manage/enroll',{user:teacher,body:{course_id:course,emails:accounts.student}})).data.matched,1);
  assert.equal((await request('/api/course?id='+course,{user:student})).status,200);
  assert.equal((await history(teacher)).data.items[0].active,1);
  assert.equal((await revoke()).status,200);
  assert.equal((await history(teacher)).data.items.length,2);
});

test('mixed media validation stays per item and scoped background work commits captions once',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const teacher=await signIn('teacher');
  const course_id='course-2',id=randomUUID(),route='/api/manage/video-jobs/';
  const file={title:'本機原檔',source:'file',name:'sample.mp4',size:4,fingerprint:'a'.repeat(64)};
  const input={course_id,id,items:[{...file,size:501*1024*1024},file,
    {title:'無效連結',source:'youtube',url:'invalid'},{title:'合法連結',source:'youtube',url:'https://youtu.be/demo-video1'},
    {title:'相同連結',source:'youtube',url:'https://www.youtube.com/watch?v=demo-video1'}]};
  const batch=await request(route+'create',{user:teacher,body:input});
  assert.equal(batch.status,201);
  assert.deepEqual(batch.data.jobs.map(j=>j.status),['failed','uploading','failed','queued','failed']);
  assert.deepEqual(batch.data.jobs.map(j=>j.failure_stage),['validation',null,'validation',null,'duplicate']);
  const job=batch.data.jobs[1];
  assert.equal((await request(route+'part?id='+job.id+'&number=1',
    {user:teacher,method:'PUT',raw:Uint8Array.of(1,2,3,4)})).status,200);
  assert.equal((await request(route+'uploaded',{user:teacher,body:{id:job.id}})).status,200);
  assert.equal((await request(route+'list?course='+course_id,{user:teacher})).data.backgroundEnabled,false);
  assert.equal((await request('/api/processor/jobs')).status,503);

  env.VIDEO_RUNNER_SECRET=randomBytes(32).toString('hex');
  assert.equal((await request('/api/processor/jobs')).status,401);
  assert.equal((await request('/api/processor/jobs',{headers:{'x-echo-processor-token':randomBytes(32).toString('hex')}})).status,401);
  assert.equal((await request('/api/processor/jobs',{user:teacher})).status,401);
  const headers={'x-echo-processor-token':env.VIDEO_RUNNER_SECRET};
  const askWorker=(path,body,extras)=>request('/api/processor/'+path,{headers:{...headers,...extras},body});
  assert.deepEqual((await askWorker('jobs')).data.jobs.map(x=>x.action),['process','process']);
  const claim=await askWorker('job/claim',{id:job.id});
  assert.equal(claim.status,200);
  assert.equal((await askWorker('media/'+job.id)).status,409);
  const media=await askWorker('media/'+job.id,undefined,{'X-Video-Lease':claim.data.token});
  assert.deepEqual([...media.data],[1,2,3,4]);
  const completion={id:job.id,token:claim.data.token,captions:'1\n00:00:00,000 --> 00:00:01,000\n背景轉錄測試。'};
  assert.equal((await askWorker('job/complete',completion)).status,200);
  assert.equal((await askWorker('job/complete',completion)).status,409);
  assert.equal((await askWorker('job/create',input)).status,404);
  assert.equal((await askWorker('report',{state:'verified'})).status,200);
  assert.equal(db.prepare("SELECT state FROM video_processor_health WHERE id='github'").get().state,'verified');
  assert.equal(db.prepare('SELECT count(*) n FROM segments WHERE video_id=?').get(job.id).n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM platform_announcements WHERE id=?').get('video-ready-'+job.id).n,1);
});

test('admin health uses real provider probes, exposes failures and restricts access',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const admin=await signIn('admin'),teacher=await signIn('teacher');
  Object.assign(env,{VIDEO_RUNNER_SECRET:randomBytes(32).toString('hex'),GEMINI_API_KEY:'test-key',
    YOUTUBE_CLIENT_ID:'test',YOUTUBE_CLIENT_SECRET:'test',YOUTUBE_REFRESH_TOKEN:'test'});
  db.prepare("INSERT INTO video_processor_health VALUES('github',?,'setup_failed')").run(Date.now());
  const prev=globalThis.fetch;
  t.after(()=>{globalThis.fetch=prev;});
  const called=[];
  globalThis.fetch=async url=>{
    const path=new URL(url).pathname;
    called.push(path);
    if(path.endsWith('/bot/info'))return Response.json({userId:'demo'});
    if(path.endsWith('/bot/channel/webhook/endpoint'))return Response.json({active:false,endpoint:origin+'/api/line-webhook'});
    if(path.endsWith('/channels'))return Response.json({items:[{id:'channel'}]});
    if(path.endsWith('/token'))return Response.json({access_token:'token',expires_in:3600});
    if(path.startsWith('/v1beta/models/'))return new Response(null,{status:403});
    throw Error('Unexpected provider check');
  };
  assert.equal((await request('/api/dashboard/health',{user:teacher})).status,403);
  const health=await request('/api/dashboard/health',{user:admin});
  assert.equal(health.status,200);
  const states=Object.fromEntries(health.data.services.map(item=>[item.name,item.state]));
  assert.equal(states['資料庫'],'ok');
  assert.equal(states['影片儲存'],'ok');
  assert.equal(states['LINE 助教'],'error');
  assert.equal(states['YouTube 自動上傳'],'ok');
  assert.equal(states['AI 問答'],'error');
  assert.equal(states['語音轉文字'],'error');
  assert.ok(called.some(path=>path.endsWith('/channels')));
});

test('semantic QA finds a paraphrase only in the selected course and verifies every generated claim',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const student=await signIn('student');
  env.GEMINI_API_KEY='mock-gemini';
  env.DAILY_QUESTION_LIMIT='12';
  const median='中位數是把資料排序後位在中間的數值。';
  const even='資料為偶數筆時，取中央兩筆的平均值。';
  db.prepare("INSERT INTO segments VALUES('median-even','vid-2',42,56,?)").run(even);
  db.prepare("UPDATE segments SET text=? WHERE id='segment-7'").run('其他課程的私人教材');
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  const vector=(index,length=768)=>Array.from({length},(_,i)=>Number(i===index));
  const indexed=[],queries=[],drafts=[],reviews=[];
  const paraphrase='如何找出一串觀測結果的典型位置？';
  const summary='先將觀測值依序排列，以最中央的位置代表這組資料。';
  let mode='grounded';
  const output=value=>Response.json({usageMetadata:{totalTokenCount:120},
    candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]});
  globalThis.fetch=async (url,options)=>{
    const payload=JSON.parse(options.body);
    assert.equal(options.headers['x-goog-api-key'],'mock-gemini');
    if(url.endsWith(':batchEmbedContents')){
      const texts=payload.requests.map(item=>{
        assert.equal(item.taskType,'RETRIEVAL_DOCUMENT');
        assert.equal(item.outputDimensionality,768);
        return item.content.parts[0].text;
      });
      indexed.push(...texts);
      return Response.json({embeddings:texts.map(text=>({values:vector(text===median||text===even?0:1)}))});
    }
    if(url.endsWith(':embedContent')){
      const query=payload.content.parts[0].text;
      if(payload.taskType==='SEMANTIC_SIMILARITY')return Response.json({embedding:{values:vector(0,128)}});
      assert.equal(payload.taskType,'RETRIEVAL_QUERY');
      queries.push(query);
      if(query.includes('服務測試'))return new Response(null,{status:503});
      return Response.json({embedding:{values:vector(query.includes('火山')?1:0)}});
    }
    assert.ok(url.endsWith(':generateContent'));
    const input=JSON.parse(payload.contents[0].parts[0].text);
    if(input.passages){
      drafts.push(input);
      const n=input.passages.find(row=>row.text===median).n;
      const second=input.passages.find(row=>row.text===even).n;
      if(mode==='fabricated')return output({status:'answered',claims:[{text:summary,sources:[{n,quote:'逐字稿未出現的內容'}]}]});
      const text=mode==='unsupported'?'平均數一定等於中位數。':summary;
      return output({status:'answered',claims:[
        {text,sources:[{n,quote:median}]},
        {text:'若筆數為雙數，則把中間兩筆相加後除以二。',sources:[{n:second,quote:even}]}
      ]});
    }
    reviews.push(input);
    return output({supported:mode!=='unsupported'});
  };
  const ask=(question,course_id='course-2',extra={})=>request('/api/ask',{user:student,body:{course_id,question,...extra}});
  delete env.GEMINI_API_KEY;
  assert.equal((await ask(paraphrase)).data.status,'no_match');
  env.GEMINI_API_KEY='mock-gemini';
  const chat=(await request('/api/conversations',{user:student,body:{course_id:'course-2'}})).data.id;
  const winner=(await ask(paraphrase,'course-2',{conversation_id:chat})).data;
  assert.equal(winner.status,'answered');
  assert.equal(winner.mode,'gemini');
  assert.equal(winner.retrieval,'semantic');
  assert.match(winner.answer,/代表這組資料。〔1〕/);
  assert.match(winner.answer,/相加後除以二。〔2〕/);
  assert.deepEqual(winner.sources.map(s=>[s.video_id,s.start,s.end,s.excerpt]),[['vid-2',23,41,median],['vid-2',42,56,even]]);
  assert.deepEqual(indexed.sort(),[median,even].sort());
  assert.deepEqual(reviews[0].claims[1].quotes,[even]);
  const history=(await request('/api/conversation?course_id=course-2&id='+chat,{user:student})).data.messages;
  assert.equal(history[0].mode,'gemini');
  assert.equal(history[0].sources[0].start,23);
  const followup=await ask('那它怎麼找？','course-2',{conversation_id:chat});
  assert.equal(followup.data.status,'answered');
  assert.equal(queries.at(-1),paraphrase+' 那它怎麼找？');
  assert.deepEqual(drafts.at(-1).previous,[paraphrase]);
  const refused=await ask('火山為什麼會噴發？','course-2',{conversation_id:chat});
  assert.equal(refused.data.code,'NO_RELEVANT_EVIDENCE');
  assert.deepEqual(refused.data.sources,[]);
  assert.equal(drafts.length,2);
  assert.deepEqual(drafts.flatMap(d=>d.passages.map(p=>p.text)),[even,median,even,median]);
  assert.equal((await ask('服務測試','course-2',{conversation_id:chat})).data.code,'QA_RETRIEVAL_FAILED');
  assert.equal((await ask(paraphrase,'course-1')).data.code,'NO_INDEX');
  assert.equal((await ask(paraphrase,'course-7')).status,403);

  mode='unsupported';
  const rejected=(await ask('中位數怎麼找？','course-2',{conversation_id:chat})).data;
  assert.equal(rejected.status,'no_match');
  assert.deepEqual(rejected.sources,[]);
  mode='fabricated';
  const badCitation=(await ask('中位數如何計算？','course-2',{conversation_id:chat})).data;
  assert.equal(badCitation.code,'QA_SERVICE_FAILED');
  assert.deepEqual(badCitation.sources,[]);
  assert.equal(reviews.length,3);
});

test('the authorized background worker indexes existing cues and invalidates edited or removed vectors',async t=>{
  const {db,env,request}=await classroom(t);
  env.GEMINI_API_KEY='mock-gemini';
  env.VIDEO_RUNNER_SECRET=randomBytes(32).toString('hex');
  const headers={'X-Echo-Processor-Token':env.VIDEO_RUNNER_SECRET};
  const job='/api/processor/index-embeddings';
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  let malformed=false;
  globalThis.fetch=async (url,options)=>{
    assert.ok(url.endsWith(':batchEmbedContents'));
    const {requests}=JSON.parse(options.body);
    return Response.json({embeddings:requests.map(()=>({values:Array.from({length:malformed?1:768},()=>1)}))});
  };
  assert.equal((await request(job,{body:{}})).status,401);
  assert.equal((await request('/api/processor/jobs',{headers})).data.embeddingPending,true);
  assert.deepEqual((await request(job,{headers,body:{}})).data,{indexed:6,pending:false});
  assert.deepEqual((await request(job,{headers,body:{}})).data,{indexed:0,pending:false});
  db.exec("UPDATE segments SET text='新版字幕' WHERE id='segment-2'; DELETE FROM segments WHERE id='segment-3';");
  assert.equal(db.prepare('SELECT COUNT(*) n FROM segment_embeddings').get().n,4);
  malformed=true;
  assert.equal((await request(job,{headers,body:{}})).status,503);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM segment_embeddings').get().n,4);
  malformed=false;
  assert.deepEqual((await request(job,{headers,body:{}})).data,{indexed:1,pending:false});
});

test('video quizzes unlock after watching, scope the evidence, and report pass or fail in both student views',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const student=await signIn('student'),second=await signIn('second'),teacher=await signIn('teacher');
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  env.GEMINI_API_KEY='quiz-test-key';
  const caption='中位數是把資料排序後位在中間的數值。';
  let generated=0,confirmed=0;
  db.prepare("INSERT INTO videos VALUES('vid-extra','course-2','另一部影片','/demo.mp4',NULL)").run();
  db.prepare("INSERT INTO segments VALUES('other-immutable','vid-extra',0,20,'這一部是另一份課程的測驗內容。')").run();
  globalThis.fetch=async (url,options)=>{
    assert.ok(url.endsWith(':generateContent'));
    const payload=JSON.parse(options.body);
    const data=JSON.parse(payload.contents[0].parts[0].text);
    let value;
    if(data.passages){
      assert.deepEqual(data.passages,[{n:1,text:caption}]);
      value={items:[{n:1,question:'第 '+(++generated)+' 題：何者為中位數的定義？',
        correct:'排序後正中央的數值',wrong:['最小的數值','最大的數值','所有數值的總和'],quote:caption}]};
    }else{
      confirmed++;
      assert.deepEqual(data.map(item=>item.quote),[caption]);
      value={valid:true};
    }
    return Response.json({usageMetadata:{totalTokenCount:140},
      candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]});
  };
  const quiz=(body,user=student,video='vid-2')=>request('/api/quiz?course_id=course-2&video_id='+video,{user,body});
  assert.equal((await quiz(undefined,second)).status,403);
  assert.equal((await quiz(undefined,teacher)).status,403);
  assert.equal((await request('/api/quiz?course_id=demo')).status,401);
  assert.equal((await quiz({action:'start'},student,'vid-3')).data.code,'QUIZ_VIDEO_DENIED');
  assert.equal((await quiz({action:'start'})).data.code,'QUIZ_WATCH_REQUIRED');
  const playback={course_id:'course-2',video_id:'vid-2',view_id:randomUUID()};
  assert.equal((await request('/api/progress',{user:student,body:{...playback,event:'open'}})).status,200);
  const complete=await request('/api/progress',{user:student,body:{...playback,event:'tick',duration:50,position:50,ranges:[[0,25],[25,50]]}});
  assert.equal(complete.data.completed,true);
  const start={action:'start'};
  const first=(await quiz(start)).data;
  assert.equal(first.state,'ready',JSON.stringify(first));
  assert.deepEqual(Object.keys(first.items[0]).sort(),['options','question']);
  assert.deepEqual((await quiz(start)).data,first);
  assert.deepEqual((await quiz()).data.attempt,first);
  assert.equal(generated,1);
  assert.equal((await quiz({action:'submit',id:first.id,answers:[]})).status,400);
  const wrong=first.items[0].options.findIndex(option=>option!=='排序後正中央的數值');
  const unsuccessful=(await quiz({action:'submit',id:first.id,answers:[wrong]})).data;
  assert.equal(unsuccessful.passed,false);
  let course=(await request('/api/course?id=course-2',{user:student})).data;
  assert.deepEqual(course.quiz,{'vid-2':'failed'});
  const dashboard=async()=>((await request('/api/dashboard',{user:student})).data.courses.find(c=>c.id==='course-2'));
  assert.equal((await dashboard()).quizzes_failed,1);

  const retake=(await quiz(start)).data;
  assert.notEqual(retake.id,first.id);
  assert.notEqual(retake.items[0].question,first.items[0].question);
  assert.equal((await quiz()).data.status,'failed');
  const correct=retake.items[0].options.indexOf('排序後正中央的數值');
  const submit={action:'submit',id:retake.id,answers:[correct]};
  const graded=(await quiz(submit)).data;
  assert.equal(graded.score,1);
  assert.equal(graded.passed,true);
  assert.deepEqual(graded.items[0].source,{segment_id:'segment-2',video_id:'vid-2',title:'教材 2',start:23,end:41,quote:caption});
  assert.deepEqual((await quiz({...submit,answers:[wrong]})).data,graded);
  assert.deepEqual((await quiz(start)).data,graded);
  course=(await request('/api/course?id=course-2',{user:student})).data;
  assert.deepEqual(course.quiz,{'vid-2':'passed'});
  const done=await dashboard();
  assert.deepEqual([done.quizzes_passed,done.quizzes_failed,done.videos],[1,0,2]);
  assert.equal(confirmed,2);
});

test('single-video legacy quiz results migrate and retired demo accounts cannot sign in',async t=>{
  const {db,request}=await classroom(t,db=>{
    const save=db.prepare("INSERT INTO course_quiz_attempts(id,user_id,course_id,revision,phase,state,started_at,items,answers,score) VALUES(?,'student','course-2',0,?,'graded',1,?,'[0]',1)");
    save.run(randomUUID(),'pre',JSON.stringify([{source:{video_id:'vid-2'}}]));
    save.run(randomUUID(),'post',JSON.stringify([{source:{video_id:'vid-2'}}]));
    save.run(randomUUID(),'post',JSON.stringify([{source:{video_id:'vid-2'}},{source:{video_id:'vid-3'}}]));
  });
  assert.deepEqual({...db.prepare('SELECT video_id,passed FROM video_quiz_attempts').get()},{video_id:'vid-2',passed:1});
  assert.equal(db.prepare('SELECT count(*) n FROM course_quiz_attempts').get().n,3);
  for(const role of ['student','teacher','admin']){
    const result=await request(role==='admin'?'/api/admin/login':'/api/login',{body:{email:role,role,password:'1234'}});
    assert.equal(result.status,400);
    assert.equal(result.cookie,undefined);
  }
  const token=randomUUID();
  db.prepare("INSERT INTO sessions VALUES(?,'demo-teacher',?)").run(createHash('sha256').update(token).digest('hex'),Date.now()+60000);
  assert.equal((await request('/api/me',{headers:{cookie:'echo_session='+token}})).data.user,null);
});

test('question sharing is private by default, bound to the instructor, and recalled from summaries and short topics',async t=>{
  const {db,env,request,signIn}=await classroom(t);
  const student=await signIn('student'),second=await signIn('second'),teacher=await signIn('teacher'),
    stranger=await signIn('stranger'),admin=await signIn('admin');
  const course_id='course-2',path='/api/question-sharing',feedback='/api/manage/question-feedback';
  db.prepare("INSERT INTO enrollments VALUES('second',?)").run(course_id);
  const caption='中位數是把資料排序後位在中間的數值。';
  const save=db.prepare("INSERT INTO questions(id,user_id,course_id,question,answer,sources) VALUES(?,?,?,?,?,?)");
  save.run('line-test-question','student',course_id,'如果有四筆資料怎麼找中位數？','回答',
    JSON.stringify([{segment_id:'segment-2',video_id:'vid-2',start:23,end:41,text:caption}]));
  save.run('private-q','student',course_id,'這是私人提問','回答','[]');
  db.prepare("INSERT INTO faq_cache(course_id,query,response,expires,hits) VALUES(?,?,'{}',?,3)")
    .run(course_id,'example:這是私人提問',Date.now()+60000);
  const share=(id,shared,user=student)=>request(path,{user,body:{id,shared,course_id}});
  const teacherPage=(user=teacher)=>request(feedback+'?course='+course_id,{user});
  assert.equal((await share('line-test-question',true,second)).status,404);
  assert.equal((await teacherPage(stranger)).status,403);
  assert.equal((await teacherPage(admin)).status,403);
  assert.equal((await teacherPage()).data.items.length,0);
  assert.equal((await request('/api/manage/detail?course='+course_id,{user:teacher})).data.topics,undefined);
  assert.deepEqual((await request('/api/manage/faq?course='+course_id,{user:teacher})).data,{count:1,hits:3});
  const mine=await request(path+'?course_id='+course_id,{user:student});
  assert.ok(mine.data.items.every(item=>!item.shared));
  assert.equal(mine.data.items.find(item=>item.id==='line-test-question').channel,'LINE');

  assert.equal((await share('line-test-question',true)).status,200);
  const one=(await teacherPage()).data;
  assert.equal(one.items.length,1);
  assert.deepEqual(one.items[0].source,{videoId:'vid-2',title:'教材 2',start:23});
  assert.equal(one.items[0].user_id,undefined);
  assert.equal((await request('/api/short-studio?course='+course_id,{user:teacher})).data.topics[0].question,one.items[0].question);
  assert.equal((await request('/api/short-studio?course='+course_id,{user:admin})).data.topics.length,0);

  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  env.GEMINI_API_KEY='feedback-key';
  let retract=false;
  globalThis.fetch=async(url,options)=>{
    assert.ok(url.endsWith(':generateContent'));
    const data=JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
    assert.deepEqual(data,[{n:1,question:'如果有四筆資料怎麼找中位數？'}]);
    if(retract)assert.equal((await share('line-test-question',false)).status,200);
    return Response.json({usageMetadata:{totalTokenCount:100},candidates:[{finishReason:'STOP',content:{parts:[
      {text:JSON.stringify({groups:[{topic:'偶數筆的中位數',suggestion:'下次可補上四筆資料的算例。',refs:[1]}]})}
    ]}}]});
  };
  const summarize=()=>request(feedback,{user:teacher,body:{action:'summarize',course_id}});
  const report=await summarize();
  assert.equal(report.data.analyzed,1);
  assert.equal(report.data.groups[0].examples[0].source.start,23);
  retract=true;
  assert.equal((await summarize()).status,409);
  const recalled=(await teacherPage()).data;
  assert.ok(recalled.revision>one.revision);
  assert.deepEqual(recalled.items,[]);
  assert.deepEqual((await request('/api/short-studio?course='+course_id,{user:teacher})).data.topics,[]);
  assert.equal((await share('line-test-question',true)).status,200);
  db.prepare("UPDATE courses SET teacher_id='stranger' WHERE id=?").run(course_id);
  assert.equal((await teacherPage()).status,403);
  assert.deepEqual((await teacherPage(stranger)).data.items,[]);
});

test('course maps validate JSON dependencies and course scope, and only publish reviewed drafts',async t=>{
  const {env,request,signIn}=await classroom(t);
  const student=await signIn('student'),teacher=await signIn('teacher'),stranger=await signIn('stranger');
  const course_id='course-2',path='/api/manage/learning-map';
  const change=(body,user=teacher)=>request(path,{user,body:{course_id,...body}});
  const readClassroom=()=>request('/api/course?id='+course_id,{user:student});
  const graph={version:1,nodes:[
    {id:'base',title:'先排序',prerequisites:[],videoId:'vid-2',start:23},
    {id:'median',title:'找到中間值',prerequisites:['base'],videoId:'vid-2',start:27}
  ]};
  assert.equal((await change({action:'save',revision:0,map:graph},stranger)).status,403);
  assert.equal((await change({action:'save',revision:0,map:graph},student)).status,403);
  assert.equal((await change({action:'save',revision:0,map:{...graph,nodes:[{...graph.nodes[0],videoId:'vid-3'}]}})).status,400);
  assert.equal((await change({action:'save',revision:0,map:{...graph,nodes:[{...graph.nodes[0],prerequisites:['median']},graph.nodes[1]]}})).status,400);
  assert.equal((await change({action:'save',revision:0,map:'{invalid'})).status,400);
  const draft=await change({action:'save',revision:0,map:JSON.stringify(graph)});
  assert.equal(draft.status,200,JSON.stringify(draft.data));
  assert.equal(draft.data.revision,1);
  assert.equal(draft.data.published,null);
  assert.equal((await readClassroom()).data.learningMap,null);
  assert.equal((await change({action:'publish',revision:0})).status,409);
  const published=await change({action:'publish',revision:1});
  assert.equal(published.status,200);
  assert.deepEqual((await readClassroom()).data.learningMap,published.data.published);

  const prev=globalThis.fetch;
  t.after(()=>{globalThis.fetch=prev;});
  env.GEMINI_API_KEY='map-test';
  let cue=1;
  globalThis.fetch=async (url,options)=>{
    assert.ok(url.endsWith(':generateContent'));
    const input=JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
    assert.equal(input.passages.length,1);
    assert.match(input.passages[0].text,/中位數/);
    return Response.json({usageMetadata:{totalTokenCount:120},candidates:[{finishReason:'STOP',content:{parts:[
      {text:JSON.stringify({nodes:[{id:'review',title:'回顧中位數',prerequisites:[],cue}]})}
    ]}}]});
  };
  const ai=await change({action:'generate',revision:2});
  assert.equal(ai.status,200,JSON.stringify(ai.data));
  assert.deepEqual(ai.data.draft.nodes,[{id:'review',title:'回顧中位數',description:'',prerequisites:[],videoId:'vid-2',start:23}]);
  assert.deepEqual((await readClassroom()).data.learningMap,published.data.published);
  cue=999;
  assert.equal((await change({action:'generate',revision:3})).status,503);
  const final=await change({action:'publish',revision:3});
  assert.deepEqual((await readClassroom()).data.learningMap,final.data.draft);
});

test('chapter maps publish video lessons and placeholders without replacing existing media',async t=>{
  const {db,request,signIn}=await classroom(t);
  const teacher=await signIn('teacher'),student=await signIn('student');
  const course_id='course-2',path='/api/manage/learning-map';
  const manage=body=>request(path,{user:teacher,body:{course_id,...body}});
  const readClassroom=()=>request('/api/course?id='+course_id,{user:student});
  db.prepare("INSERT INTO videos(id,course_id,title,url) VALUES('vid-extra',?,'補充影片','/demo.mp4')").run(course_id);
  const before=await readClassroom();
  assert.deepEqual(before.data.chapters[0].lessons.map(item=>item.videoId),['vid-2','vid-extra']);
  const map={version:2,chapters:[{id:'start',title:'基礎'},{id:'next',title:'進階'},{id:'apply',title:'實作'}],nodes:[
    {id:'intro',title:'先認識統計',chapterId:'start',videoId:'vid-2',start:23,prerequisites:[]},
    {id:'compare',title:'比較不同資料集',chapterId:'next',videoId:null,prerequisites:['intro'],position:{x:108,y:144}},
  ]};
  for(const invalid of [
    {...map.nodes[1],chapterId:'unknown'},
    {...map.nodes[1],videoId:'vid-3'},
    {...map.nodes[1],position:{x:0,y:-1}},
  ]){
    assert.equal((await manage({action:'save',revision:0,map:{...map,nodes:[map.nodes[0],invalid]}})).status,400);
  }
  const saved=await manage({action:'save',revision:0,map});
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  assert.deepEqual(saved.data.draft.nodes[1].position,{x:108,y:144});
  assert.equal(saved.data.draft.nodes[1].videoId,null);
  assert.equal((await readClassroom()).data.learningMap,null);
  assert.equal((await manage({action:'publish',revision:1})).status,200);
  const released=(await readClassroom()).data;
  assert.deepEqual(released.chapters.map(item=>item.title),['基礎','進階','實作','其他課程影片']);
  assert.deepEqual(released.chapters[0].lessons[0],{id:'intro',title:'先認識統計',videoId:'vid-2',start:23});
  assert.equal(released.chapters[1].lessons[0].videoId,null);
  assert.deepEqual(released.chapters[2].lessons,[]);
  assert.equal(released.chapters[3].lessons[0].videoId,'vid-extra');
  assert.deepEqual(released.videos,before.data.videos);

  db.prepare("DELETE FROM videos WHERE id='vid-2'").run();
  assert.equal((await readClassroom()).data.chapters[0].lessons[0].videoId,null);
  db.prepare("INSERT OR IGNORE INTO courses(id,title,teacher_id,published,public_demo) VALUES('demo-python','Python 入門','system',1,1)").run();
  const demo=(await request('/api/course?id=demo-python',{user:student})).data;
  assert.ok(demo.chapters.length>=3);
  assert.ok(demo.learningMap.nodes.some(node=>node.prerequisites.length>1));
  assert.equal(demo.learningMap.nodes.filter(node=>node.videoId).length,4);
});

test('the public catalog exposes no lessons and signed-in members can play and read captions',async t=>{
  const {default:demoWorker}=await import('../dist/server/index.js?public-intro');
  const {db,request,signIn}=await classroom(t,undefined,demoWorker);
  const guest=await request('/api/courses');
  assert.equal(guest.data.courses.length,4);
  assert.ok(guest.data.courses.every(item=>Object.keys(item).length===4&&item.open_to_members===1));
  for(const path of ['/api/course?id=demo','/demo.mp4','/intro-media/python-variables-types.vtt',
    '/api/captions?course_id=demo&video=demo-video','/api/ask','/api/dashboard']){
    assert.equal((await request(path)).status,401,path);
  }
  const member=await signIn('second');
  assert.equal((await request('/api/course?id=course-2',{user:member})).status,403);
  for(const id of ['demo','demo-media','demo-statistics','demo-python']){
    const response=await request('/api/course?id='+id,{user:member});
    assert.equal(response.status,200);
    const {learningMap,videos}=response.data;
    const opening=learningMap.nodes.slice(0,Math.ceil(learningMap.nodes.length/4));
    for(const node of opening){
      const video=videos.find(item=>item.id===node.videoId);
      assert.ok(video,'missing opening lesson '+id+' / '+node.id);
      const media=await request(video.url,{user:member,headers:{Range:'bytes=0-63'}});
      assert.equal(media.status,206);
      assert.equal(media.headers.get('content-type'),'video/mp4');
      assert.equal(media.data.length,64);
      assert.match(media.headers.get('cache-control'),/no-store/);
      assert.ok(db.prepare('SELECT id FROM segments WHERE video_id=?').get(video.id));
      if(id==='demo-python'){
        const captions=await request(video.captions,{user:member});
        assert.equal(captions.status,200);
        assert.match(captions.headers.get('content-type'),/^text\/vtt/);
        assert.match(new TextDecoder().decode(captions.data),/^WEBVTT\n\n00:00:00\.000 -->/);
      }
    }
  }
  const answer=await request('/api/ask',{user:member,body:{course_id:'demo-python',question:'True 和 False 代表什麼？'}});
  assert.equal(answer.data.status,'answered');
  assert.ok(answer.data.sources.some(item=>item.video_id==='python-variables-types'));
});

test('formal students keep public demo questions in the dashboard and can see why sharing needs an instructor',async t=>{
  const {db,request,signIn}=await classroom(t);
  const student=await signIn('student'),other=await signIn('second');
  const course='demo-student-history',visibleQuestion='中位數如何計算？';
  db.prepare("INSERT INTO courses(id,title,description,teacher_id,published,public_demo) VALUES(?,?,'','system',1,1)").run(course,'公開統計示範');
  db.prepare("INSERT INTO videos(id,course_id,title,url) VALUES('demo-history-video',?,'中位數','/demo.mp4')").run(course);
  db.prepare("INSERT INTO segments VALUES('demo-history-cue','demo-history-video',12,24,'中位數是把資料排序後位在中間的數值。')").run();
  const ask=await request('/api/ask',{user:student,body:{course_id:course,question:visibleQuestion}});
  assert.equal(ask.status,200);
  assert.equal(ask.data.state,'completed');
  const dashboard=await request('/api/dashboard',{user:student});
  assert.ok(dashboard.data.recent.some(item=>item.course_id===course&&item.question===visibleQuestion));
  assert.ok(dashboard.data.recent.some(item=>item.course_id==='course-2'));
  assert.equal(dashboard.data.stats.questions,2);
  assert.deepEqual((await request('/api/dashboard',{user:other})).data.recent,[]);
  const demo=await request('/api/course?id='+course,{user:student});
  assert.equal(demo.data.questionSharing.available,false);
  assert.match(demo.data.questionSharing.reason,/沒有指派授課教師/);
  assert.equal((await request('/api/question-sharing?course_id='+course,{user:student})).data.items[0].id,ask.data.id);
  assert.equal((await request('/api/question-sharing',{user:student,body:{course_id:course,id:ask.data.id,shared:true}})).status,409);
  const formal=await request('/api/course?id=course-2',{user:student});
  assert.deepEqual(formal.data.questionSharing,{available:true,reason:null});
  const real=await request('/api/ask',{user:student,body:{course_id:'course-2',question:'中位數是什麼？'}});
  const share=await request('/api/question-sharing',{user:student,body:{course_id:'course-2',id:real.data.id,shared:true}});
  assert.equal(share.data.shared,true);
  const history=await request('/api/conversation?course_id=course-2&id='+real.data.conversation_id,{user:student});
  assert.ok(history.data.messages.find(message=>message.id===real.data.id).shared);
  const recall=await request('/api/question-sharing',{user:student,body:{course_id:'course-2',id:real.data.id,shared:false}});
  assert.equal(recall.data.shared,false);
});

test('an open course accepts sharing with its instructor from a signed-in member',async t=>{
  const {db,request,signIn}=await classroom(t);
  const teacher=await signIn('teacher'),student=await signIn('second');
  db.prepare("UPDATE courses SET public_demo=1 WHERE id='course-2'").run();
  assert.equal((await request('/api/course?id=course-2')).status,401);
  const course=await request('/api/course?id=course-2',{user:student});
  assert.equal(course.status,200);
  assert.equal(course.data.course.open_to_members,1);
  assert.equal(course.data.course.teacher_name,'teacher');
  const response=await request('/api/ask',{user:student,body:{course_id:'course-2',question:'中位數是什麼？'}});
  assert.equal(response.data.status,'answered');
  assert.equal((await request('/api/question-sharing',{user:student,body:{course_id:'course-2',id:response.data.id,shared:true}})).status,200);
  const feedback=await request('/api/manage/question-feedback?course=course-2',{user:teacher});
  assert.equal(feedback.data.items[0].question,'中位數是什麼？');
});

test('privacy and accessibility cases can be submitted publicly and processed only by an administrator',async t=>{
  const {request,signIn,env}=await classroom(t);
  const admin=await signIn('admin'),teacher=await signIn('teacher');
  env.PRIVACY_OPERATOR_NAME='課務服務團隊';
  assert.equal((await request('/api/me')).data.privacyOperator,'課務服務團隊');
  for(const page of ['/privacy','/accessibility','/terms','/support']){
    const result=await request(page);
    assert.equal(result.status,200);
    assert.match(result.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  }
  const body={kind:'access',email:'member@example.test',details:'申請閱覽學習紀錄。'};
  assert.equal((await request('/api/privacy-request',{body,headers:{origin:'https://other.example.test'}})).status,403);
  const submitted=await request('/api/privacy-request',{body});
  assert.equal(submitted.status,201);
  const path='/api/admin/privacy-requests';
  assert.equal((await request(path)).status,401);
  assert.equal((await request(path,{user:teacher})).status,403);
  const {items}= (await request(path,{user:admin})).data;
  assert.equal(items[0].id,submitted.data.id);
  assert.equal(items[0].email,body.email);
  const update={id:items[0].id,updated_at:items[0].updated_at,status:'closed'};
  assert.equal((await request(path,{user:teacher,body:update})).status,403);
  assert.equal((await request(path,{user:admin,body:update})).status,200);
  assert.equal((await request(path,{user:admin,body:update})).status,409);
  assert.equal((await request(path,{user:admin})).data.items[0].status,'closed');
});

test('students can share completed questions with insufficient evidence and recall them',async t=>{
  const {request,signIn}=await classroom(t);
  const student=await signIn('student'),teacher=await signIn('teacher');
  for(const [course_id,question] of [['course-1','老師有推薦的參考書嗎？'],['course-2','如何更換自行車輪胎？']]){
    const ask=await request('/api/ask',{user:student,body:{course_id,question}});
    const {id,conversation_id}=ask.data;
    assert.equal(ask.status,200);
    assert.equal(ask.data.state,'completed');
    assert.equal(ask.data.status,'no_match');
    assert.deepEqual(ask.data.sources,[]);
    const teacherPage=()=>request('/api/manage/question-feedback?course='+course_id,{user:teacher});
    assert.deepEqual((await teacherPage()).data.items,[]);
    const share=shared=>request('/api/question-sharing',{user:student,body:{course_id,id,shared}});
    assert.equal((await share(true)).data.shared,true);
    const {messages}= (await request('/api/conversation?course_id='+course_id+'&id='+conversation_id,{user:student})).data;
    assert.ok(messages.find(item=>item.id===id&&item.status==='no_match'&&item.shared));
    const [entry]=(await teacherPage()).data.items;
    assert.equal(entry.question,question);
    assert.equal(entry.source,null);
    assert.equal((await share(false)).data.shared,false);
    assert.deepEqual((await teacherPage()).data.items,[]);
  }
});

test('formal initial credentials require an activation code and are replaced in one login',async t=>{
  const {db,request}=await classroom(t);
  const email='activation-admin@example.test',id='activation-admin',code='owned-secret-for-account-activation';
  const hash=await credential('1234');
  db.prepare("INSERT INTO users(id,email,name,role,password,must_change_password) VALUES(?,?,'啟用測試','admin',?,1)").run(id,email,hash);
  db.prepare('INSERT INTO account_initial_codes VALUES(?,?)').run(id,createHash('sha256').update(code).digest('hex'));
  const login=body=>request('/api/admin/login',{body:{email,password:'1234',...body}});
  const initial=await login({});
  assert.equal(initial.data.code,'ACCOUNT_ACTIVATION_REQUIRED');
  assert.equal(initial.cookie,undefined);
  assert.equal((await login({activation:'bad',newPassword:password})).data.code,'ACCOUNT_ACTIVATION_INVALID');
  assert.equal((await login({activation:code,newPassword:'1234'})).data.code,'ACCOUNT_ACTIVATION_PASSWORD');
  const active=await login({activation:code,newPassword:password});
  assert.equal(active.status,200);
  assert.equal(active.data.user.mustChangePassword,false);
  assert.equal(db.prepare('SELECT count(*) count FROM account_initial_codes WHERE user_id=?').get(id).count,0);
  assert.equal((await login({activation:code,newPassword:'Another-strong-123'})).status,401);
  assert.equal((await login({password})).status,200);
});
