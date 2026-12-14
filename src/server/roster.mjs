import {credential} from './accounts.mjs';

const MAX=200;
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const stmt=(db,sql,...params)=>db.prepare(sql).bind(...params);
const all=async(db,sql,...params)=>(await stmt(db,sql,...params).all()).results;
const chunks=(items,size)=>Array.from({length:Math.ceil(items.length/size)},(_,i)=>items.slice(i*size,i*size+size));

function parseCSV(csv){
  if(typeof csv!=='string'||csv.length>200000)fail('請提供 UTF-8 CSV，檔案最大 200 KB。');
  const rows=[];
  let values=[],field='',line=1,rowLine=1,quoted=false,closed=false;
  function pushField(){values.push(field.trim());field='';closed=false;}
  function pushRow(){pushField();if(values.some(Boolean))rows.push({line:rowLine,values});values=[];}
  const content=csv.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  for(let i=0;i<content.length;i++){
    const c=content[i];
    if(quoted){
      if(c==='"'&&content[i+1]==='"'){field+='"';i++;}
      else if(c==='"'){quoted=false;closed=true;}
      else {field+=c;if(c==='\n')line++;}
    }else if(c===',')pushField();
    else if(c==='\n'){pushRow();rowLine=++line;}
    else if(c==='"'&&!field.trim()&&!closed){field='';quoted=true;}
    else if(c==='"'||(closed&&!/\s/.test(c)))fail('CSV 第 '+line+' 行的引號格式不正確。');
    else field+=c;
  }
  if(quoted)fail('CSV 第 '+rowLine+' 行的引號未關閉。');
  pushRow();
  const header=rows.shift();
  if(!header)fail('CSV 沒有欄位名稱。');
  const names=header.values.map(s=>s.toLowerCase().replace(/[ _-]/g,''));
  const name=names.findIndex(s=>['姓名','name'].includes(s));
  const email=names.findIndex(s=>['email','電子郵件','信箱'].includes(s));
  const number=names.findIndex(s=>['學號','studentid','studentnumber'].includes(s));
  if([name,email,number].includes(-1)||new Set(names).size!==names.length)
    fail('CSV 需要「姓名、Email、學號」三個欄位。');
  if(!rows.length)fail('CSV 沒有學生資料。');
  if(rows.length>MAX)fail('一次最多匯入 200 筆學生資料。');
  return rows.map(row=>({row:row.line,name:row.values[name]||'',email:(row.values[email]||'').toLowerCase(),
    studentNumber:row.values[number]||'',invalid:row.values.length!==names.length}));
}

async function lookup(db,courseId,emails){
  const found=[];
  for(const batch of chunks([...new Set(emails)],75)){
    found.push(...await all(db,
      'SELECT u.id,u.email,u.disabled,u.role,EXISTS(SELECT 1 FROM enrollments e WHERE e.user_id=u.id AND e.course_id=?) enrolled FROM users u WHERE u.email COLLATE NOCASE IN ('+batch.map(()=>'?').join(',')+')',courseId,...batch));
  }
  return new Map(found.map(user=>[user.email.toLowerCase(),user]));
}
function isEmail(email){return email.length<=200&&EMAIL.test(email);}
function classify(rows,found){
  const seen=new Set();
  return rows.map(item=>{
    const {email,name,studentNumber}=item,user=found.get(email);
    let state,reason;
    if(item.invalid)reason='欄位數量與標題列不一致';
    else if(!isEmail(email))reason='缺少有效的完整 Email';
    else if(seen.has(email))reason='與前面的有效資料重複';
    else if(user&&user.role!=='student')reason='這個 Email 已屬於非學生帳號';
    else if(user?.disabled)reason='學生帳號已停用';
    else if(user?.enrolled)reason='已在修課名單';
    else if(!user&&(!name||name.length>80))reason='新帳號須有姓名，最多 80 字';
    else if(!user&&!/^[A-Za-z0-9-]{1,40}$/.test(studentNumber))reason='新帳號須有學號，僅可使用英數字或連字號';
    else state=user?'add':'create';
    if(state||user?.enrolled)seen.add(email);
    return {...item,state:state||'skip',reason};
  });
}
const report=rows=>({
  created:rows.filter(row=>row.state==='create').length,
  added:rows.filter(row=>row.state==='add').length,
  skipped:rows.filter(row=>row.state==='skip').length,
  rows:rows.map(({row,email,name,state,reason})=>({row,email,name,state,reason}))
});

export async function importRoster(db,course,user,csv,preview){
  const parsed=parseCSV(csv);
  const found=await lookup(db,course.id,parsed.map(item=>item.email).filter(isEmail));
  const plan=classify(parsed,found);
  if(preview)return report(plan);
  const actionable=plan.filter(row=>row.state!=='skip');
  if(!actionable.length)return report(plan);

  const newAccounts=[];
  for(const group of chunks(actionable.filter(row=>row.state==='create'),16)){
    newAccounts.push(...await Promise.all(group.map(async row=>({
      ...row,id:crypto.randomUUID(),password:await credential(row.studentNumber)
    }))));
  }
  const managed="EXISTS(SELECT 1 FROM courses WHERE id=? AND (?='admin' OR teacher_id=?))";
  const guard=[course.id,user.role,user.id];
  const statements=chunks(newAccounts,20).map(batch=>stmt(db,
    'WITH incoming(id,email,name,password) AS (VALUES '+batch.map(()=>'(?,?,?,?)').join(',')+') '+
    "INSERT OR IGNORE INTO users(id,email,name,password,role,must_change_password) SELECT id,email,name,password,'student',1 FROM incoming WHERE "+managed,
    ...batch.flatMap(row=>[row.id,row.email,row.name,row.password]),...guard));
  for(const batch of chunks(actionable,70))statements.push(stmt(db,
    "INSERT OR IGNORE INTO enrollments(user_id,course_id) SELECT id,? FROM users WHERE role='student' AND disabled=0 AND email COLLATE NOCASE IN ("+
    batch.map(()=>'?').join(',')+') AND '+managed,course.id,...batch.map(row=>row.email),...guard));
  await db.batch(statements);
  const after=await lookup(db,course.id,actionable.map(row=>row.email));
  const createdIds=new Set(newAccounts.map(row=>row.id));
  return report(plan.map(row=>{
    if(row.state==='skip')return row;
    const linked=after.get(row.email);
    return linked?.enrolled?{...row,state:createdIds.has(linked.id)?'create':'add'}:{...row,state:'skip',reason:'課程或帳號狀態有變更，請重新確認'};
  }));
}

