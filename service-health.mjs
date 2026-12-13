import {json,resetEnabled} from './accounts.mjs';
import {lineEnabled} from './line.mjs';
import {processorEnabled} from './video-jobs.mjs';
import {youtubeChannelReady,youtubeEnabled} from './youtube.mjs';
import {embeddingModel,generationModel} from './semantic-index.mjs';

const recent=25*60*1000;
const cached=new WeakMap();
const result=(name,state,status)=>({name,state,status});

async function endpoint(url,headers={}){
  const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(6500)});
  if(!response.ok)throw Object.assign(Error('Service check failed'),{status:response.status});
  return response.json();
}
async function checked(name,probe){
  try{return await probe();}
  catch(error){
    const suffix=Number.isInteger(error.status)?'（HTTP '+error.status+'）':'';
    return result(name,'error','連線或授權檢查失敗'+suffix);
  }
}
function integrations(env,origin){
  const now=Date.now(),prior=cached.get(env);
  if(prior?.expires>now)return prior.promise;
  const aiName='AI 問答',lineName='LINE 助教',youtubeName='YouTube 自動上傳';
  const promise=Promise.all([
    env.GEMINI_API_KEY?checked(aiName,async()=>{
      const modelEndpoint='https://generativelanguage.googleapis.com/v1beta/models/';
      const headers={'x-goog-api-key':env.GEMINI_API_KEY};
      const [generation,embedding]=await Promise.all([
        endpoint(modelEndpoint+encodeURIComponent(generationModel(env)),headers),
        endpoint(modelEndpoint+encodeURIComponent(embeddingModel(env)),headers)
      ]);
      return generation.supportedGenerationMethods?.includes('generateContent')&&embedding.supportedGenerationMethods?.includes('embedContent')?
        result(aiName,'ok','已讀取 Gemini 生成與向量模型'):result(aiName,'error','Gemini 模型缺少生成或向量檢索能力');
    }):result(aiName,'ok','使用教材原文檢索'),
    lineEnabled(env)?checked(lineName,async()=>{
      const headers={authorization:'Bearer '+env.LINE_CHANNEL_ACCESS_TOKEN};
      await endpoint('https://api.line.me/v2/bot/info',headers);
      const webhook=await endpoint('https://api.line.me/v2/bot/channel/webhook/endpoint',headers);
      const expected=new URL('/api/line-webhook',env.SITE_ORIGIN||origin).href;
      return webhook.endpoint===expected&&webhook.active?result(lineName,'ok','頻道可讀取，Webhook 已啟用'):
        result(lineName,'error','頻道可讀取，Webhook 網址或啟用狀態需要確認');
    }):result(lineName,'unconfigured','尚未設定頻道憑證'),
    youtubeEnabled(env)?checked(youtubeName,async()=>await youtubeChannelReady(env)?
      result(youtubeName,'ok','OAuth 有效，已讀取頻道'):result(youtubeName,'error','此 OAuth 授權沒有可用頻道')):
      result(youtubeName,'unconfigured','尚未設定 YouTube OAuth')
  ]);
  cached.set(env,{promise,expires:now+60000});
  return promise;
}

export async function backgroundHealth(env){
  const name='語音轉文字';
  if(!processorEnabled(env))return result(name,'unconfigured','雲端執行器尚未啟用');
  const record=await env.DB.prepare("SELECT checked_at,state FROM video_processor_health WHERE id='github'").first();
  const heartbeat=record?.checked_at??null;
  if(!record||Date.now()-heartbeat>recent)return {...result(name,'error','25 分鐘內未收到雲端執行器心跳'),heartbeat};
  if(record.state==='setup_failed')return {...result(name,'error','雲端執行器啟動失敗，請查看工作紀錄'),heartbeat};
  return {...result(name,'ok',record.state==='working'?'雲端執行器已連線，正在處理':
    record.state==='verified'?'雲端樣本轉錄通過':'雲端執行器已連線'),heartbeat};
}

export async function healthAPI(req,env,user){
  if(user?.role!=='admin'||user.demo)return json({error:'需要正式管理員權限。'},403);
  if(req.method!=='GET')return json({error:'不支援此操作。'},405);
  const [database,storage,background,external]=await Promise.all([
    checked('資料庫',async()=>{await env.DB.prepare('SELECT 1 AS ready').first();return result('資料庫','ok','連線正常');}),
    env.FILES?checked('影片儲存',async()=>{await env.FILES.head('service-health');return result('影片儲存','ok','連線正常');}):
      result('影片儲存','unconfigured','尚未設定儲存空間'),
    checked('語音轉文字',()=>backgroundHealth(env)),
    integrations(env,new URL(req.url).origin)
  ]);
  return json({services:[database,storage,...external,background,...(resetEnabled(env)?
    [result('密碼重設郵件','configured','已設定寄信，未發送測試信')]:
    [result('密碼重設郵件','unconfigured','尚未設定寄信')])],checkedAt:Date.now()});
}
