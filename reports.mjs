import {json} from './accounts.mjs';

export const reportCategories=['account','course','qa','line','short','interface','other'];
export const reportImpacts=['low','medium','high','blocking'];
const statuses=['open','processing','resolved','closed'];
const maxImage=10*1024*1024;
const maxRequest=3*maxImage+65536;
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
const rows=async(db,sql,...args)=>(await stmt(db,sql,...args).all()).results;

function imageType(bytes){
  const starts=(...prefix)=>prefix.every((n,i)=>n===bytes[i]);
  const word=(start,length)=>String.fromCharCode(...bytes.subarray(start,start+length));
  if(bytes.length>=24&&starts(137,80,78,71,13,10,26,10)&&word(12,4)==='IHDR')return 'image/png';
  if(bytes.length>=4&&starts(255,216,255))return 'image/jpeg';
  if(bytes.length>=20&&word(0,4)==='RIFF'&&word(8,4)==='WEBP'&&['VP8 ','VP8L','VP8X'].includes(word(12,4)))return 'image/webp';
  return '';
}

async function submitReport(req,env,user){
  if(!['student','teacher'].includes(user.role))return json({error:'問題回報僅供學生與教師提交。'},403);
  const type=req.headers.get('content-type')||'';
  let data,images=[];
  if(type.startsWith('multipart/form-data')){
    if(Number(req.headers.get('content-length'))>maxRequest)return json({error:'最多附 3 張截圖，每張最多 10 MiB。'},413);
    let size=0;
    const limited=req.body?.pipeThrough(new TransformStream({transform(chunk,controller){
      size+=chunk.byteLength;
      if(size>maxRequest)throw Error('request too large');
      controller.enqueue(chunk);
    }}));
    try{
      const form=await new Response(limited,{headers:{'content-type':type}}).formData();
      data=Object.fromEntries(form);
      images=form.getAll('image');
    }catch{
      return json({error:size>maxRequest?'最多附 3 張截圖，每張最多 10 MiB。':'無法讀取表單，請重新選擇截圖。'},size>maxRequest?413:400);
    }
  }else data={category:'other',impact:'medium',...await req.json()};
  const description=typeof data.description==='string'?data.description.trim():'';
  if(!description||description.length>2000||!reportCategories.includes(data.category)||!reportImpacts.includes(data.impact))
    return json({error:'請選擇回報類別、影響程度，並填寫 2,000 字以內的描述。'},400);
  if(images.length>3||images.some(image=>typeof image==='string'||!image.size||image.size>maxImage))
    return json({error:'最多附 3 張截圖，每張不得超過 10 MiB。'},413);
  const attachments=[];
  for(const image of images){
    const mime=imageType(new Uint8Array(await image.slice(0,24).arrayBuffer()));
    if(!mime)return json({error:'截圖必須是有效的 JPEG、PNG 或 WebP。'},415);
    attachments.push({image,mime,id:crypto.randomUUID()});
  }
  if(attachments.length&&!env.FILES)return json({error:'目前無法儲存截圖，請稍後重試。'},503);
  const id=data.id??crypto.randomUUID(),db=env.DB;
  if(!idPattern.test(id))return json({error:'回報識別碼無效。'},400);
  const already=async()=>await first(db,'SELECT id,status FROM issue_reports WHERE id=? AND user_id=?',id,user.id);
  const previous=await already();
  if(previous)return json({id,status:previous.status});
  const saved=[];
  try{
    for(const item of attachments){
      await env.FILES.put('report-'+item.id,item.image.stream(),{httpMetadata:{contentType:item.mime}});
      saved.push(item.id);
    }
    await db.batch([
      stmt(db,'INSERT INTO issue_reports(id,user_id,description,category,impact) VALUES(?,?,?,?,?)',id,user.id,description,data.category,data.impact),
      ...attachments.map(x=>stmt(db,'INSERT INTO issue_report_images VALUES(?,?,?,?)',x.id,id,x.mime,x.image.size))
    ]);
  }catch(error){
    await Promise.allSettled(saved.map(key=>env.FILES.delete('report-'+key)));
    const prior=await already();
    if(prior)return json({id,status:prior.status});
    throw error;
  }
  return json({id,status:'open'},201);
}

async function listReports(req,db,user){
  const params=new URL(req.url).searchParams;
  const category=params.get('category')??'',impact=params.get('impact')??'',status=params.get('status')??'',before=params.get('before')??'';
  if(category&&!reportCategories.includes(category)||impact&&!reportImpacts.includes(impact)||status&&!statuses.includes(status)||before&&!/^\d{1,15}$/.test(before))
    return json({error:'回報篩選或頁碼無效。'},400);
  const admin=user.role==='admin';
  const items=await rows(db,`SELECT r.rowid cursor,r.id,r.category,r.impact,r.status,r.description,r.created_at,r.updated_at,r.revision,
    CASE WHEN ? THEN r.admin_note END admin_note,CASE WHEN ? THEN u.name END sender
    FROM issue_reports r LEFT JOIN users u ON u.id=r.user_id WHERE (? OR r.user_id=?)
      AND (?='' OR r.category=?) AND (?='' OR r.impact=?) AND (?='' OR r.status=?)
      AND (?='' OR r.rowid<?) ORDER BY r.rowid DESC LIMIT 16`,
    Number(admin),Number(admin),Number(admin),user.id,category,category,impact,impact,status,status,before,Number(before));
  const shown=items.slice(0,15);
  if(shown.length){
    const ids=shown.map(item=>item.id);
    const marks=ids.map(()=>'?').join(',');
    const attachments=await rows(db,`SELECT id,report_id,mime,size FROM issue_report_images WHERE report_id IN (${marks}) ORDER BY rowid`,...ids);
    for(const item of shown)item.images=attachments.filter(image=>image.report_id===item.id);
  }
  return json({items:shown,next:items.length>15?shown.at(-1).cursor:null});
}

async function updateReport(req,db,user){
  if(user.role!=='admin')return json({error:'需要管理員權限。'},403);
  const data=await req.json(), note=typeof data?.note==='string'?data.note.trim():'';
  if(!data||!idPattern.test(data.id??'')||!statuses.includes(data.status)||note.length>2000||
    data.revision!==undefined&&(!Number.isSafeInteger(data.revision)||data.revision<0))
    return json({error:'處理狀態或備註無效。'},400);
  const report=await first(db,'SELECT revision,admin_note FROM issue_reports WHERE id=?',data.id);
  if(!report)return json({error:'找不到問題回報。'},404);
  const revision=data.revision??report.revision,id=crypto.randomUUID(),text=data.note===undefined?report.admin_note:note;
  const result=await db.batch([
    stmt(db,`INSERT INTO issue_report_updates(id,report_id,status,note,actor_id)
      SELECT ?,id,?,?,? FROM issue_reports WHERE id=? AND revision=?`,id,data.status,text,user.id,data.id,revision),
    stmt(db,`UPDATE issue_reports SET status=?,admin_note=?,updated_at=CURRENT_TIMESTAMP,revision=revision+1
      WHERE id=? AND EXISTS(SELECT 1 FROM issue_report_updates WHERE id=?)`,data.status,text,data.id,id)
  ]);
  return result[1].meta.changes?json({ok:true,revision:revision+1}):json({error:'這筆回報已被更新，請重新載入。'},409);
}

export async function reportsAPI(req,env,user,path){
  if(!user)return json({error:'請先登入。'},401);
  if(user.demo)return json({error:'展示帳號無法操作正式問題回報。'},403);
  if(path==='/api/reports'){
    if(req.method==='POST')return submitReport(req,env,user);
    if(req.method==='GET')return listReports(req,env.DB,user);
  }
  if(path==='/api/reports/update'&&req.method==='POST')return updateReport(req,env.DB,user);
  const history=/^\/api\/reports\/history\/([\da-f-]+)$/i.exec(path);
  if(history&&req.method==='GET'){
    if(user.role!=='admin')return json({error:'需要管理員權限。'},403);
    return json({items:await rows(env.DB,`SELECT r.status,r.note,r.created_at,u.name FROM issue_report_updates r
      LEFT JOIN users u ON u.id=r.actor_id WHERE r.report_id=? ORDER BY r.rowid DESC LIMIT 40`,history[1])});
  }
  const match=/^\/api\/reports\/image\/([\da-f-]+)$/i.exec(path);
  if(match&&['GET','HEAD'].includes(req.method)){
    const image=await first(env.DB,`SELECT a.* FROM issue_report_images a JOIN issue_reports r ON r.id=a.report_id
      WHERE a.id=? AND (r.user_id=? OR ?='admin')`,match[1],user.id,user.role);
    if(!image)return json({error:'找不到截圖。'},404);
    const object=await env.FILES?.get('report-'+image.id);
    if(!object)return json({error:'截圖目前無法讀取。'},404);
    return new Response(req.method==='HEAD'?null:object.body,{headers:{'Content-Type':image.mime,'Content-Length':String(image.size),
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
  }
  return json({error:'找不到操作。'},404);
}
