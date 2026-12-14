export function youtubeId(input){
  let url;
  try{url=new URL(input);}catch{return null;}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
  const host=url.hostname.toLowerCase().replace(/^www\./,'');
  const [,segment,id]=url.pathname.split('/');
  const value=host==='youtu.be'?segment:
    ['youtube.com','m.youtube.com','music.youtube.com','youtube-nocookie.com'].includes(host)?
      (['embed','shorts','live'].includes(segment)?id:segment==='watch'?url.searchParams.get('v'):null):null;
  return /^[a-zA-Z0-9_-]{11}$/.test(value||'')?value:null;
}
export const youtubeURL=id=>'https://www.youtube.com/watch?v='+id;
export const youtubeEnabled=env=>!!(env.YOUTUBE_CLIENT_ID&&env.YOUTUBE_CLIENT_SECRET&&env.YOUTUBE_REFRESH_TOKEN);
let cached;
async function accessToken(env){
  if(!youtubeEnabled(env))throw Error('管理員尚未設定 YouTube OAuth。');
  if(cached?.expires>Date.now())return cached.token;
  const response=await fetch('https://oauth2.googleapis.com/token',{
    method:'POST',signal:AbortSignal.timeout(15000),
    body:new URLSearchParams({client_id:env.YOUTUBE_CLIENT_ID,client_secret:env.YOUTUBE_CLIENT_SECRET,refresh_token:env.YOUTUBE_REFRESH_TOKEN,grant_type:'refresh_token'})
  });
  if(!response.ok)throw Error('YouTube 授權失敗，請聯絡管理員。');
  const token=await response.json();
  if(!token.access_token)throw Error('YouTube 未核發存取憑證。');
  cached={token:token.access_token,expires:Date.now()+Math.max(0,Number(token.expires_in)-60)*1000};
  return cached.token;
}
export async function youtubeChannelReady(env){
  const token=await accessToken(env);
  const response=await fetch('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true',{
    headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(6500)
  });
  if(!response.ok)throw Object.assign(Error('YouTube 頻道授權檢查失敗'),{status:response.status});
  return Boolean((await response.json()).items?.length);
}
export async function beginMirror(env,job){
  const token=await accessToken(env);
  const result=await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{authorization:'Bearer '+token,'content-type':'application/json','x-upload-content-type':job.mime,'x-upload-content-length':String(job.size)},
    body:JSON.stringify({snippet:{title:Array.from(job.title).slice(0,100).join(''),
      ...(job.description?{description:job.description}:{})},
      status:{privacyStatus:'unlisted',...(job.synthetic===undefined?{}:{embeddable:true,containsSyntheticMedia:Boolean(job.synthetic)})}})
  });
  if(!result.ok)throw Error('YouTube 未能開始上傳（'+result.status+'）。');
  return new URL(result.headers.get('location')).href;
}
export async function mirrorPart(env,job,bytes,probe=false,allowOtherPrivacy=false){
  const url=new URL(job.mirror_session);
  if(url.protocol!=='https:'||!['www.googleapis.com','youtube.googleapis.com','upload.youtube.com','www.youtube.com'].includes(url.hostname))
    throw Error('YouTube 未傳回可用的上傳位置。');
  const authorization='Bearer '+await accessToken(env);
  const rangeOffset=response=>Number(/^bytes=0-(\d+)$/.exec(response.headers.get('range')||'')?.[1]??-1)+1;
  if(probe){
    const check=await fetch(url,{
      method:'PUT',redirect:'manual',signal:AbortSignal.timeout(20000),
      headers:{authorization,'content-range':'bytes */'+job.size},body:new Uint8Array()
    });
    if(check.status===308)job.mirror_offset=rangeOffset(check);
    else return readCompletion(check,job.size,allowOtherPrivacy);
  }
  const start=job.mirror_offset,length=Math.min(bytes,job.size-start);
  if(length<1)throw Error('YouTube 尚未回傳完成狀態，請稍後重試。');
  const object=await env.FILES.get(job.id,{range:{offset:start,length}});
  if(!object)throw Error('找不到已上傳的原始影片。');
  const response=await fetch(url,{
    method:'PUT',redirect:'manual',signal:AbortSignal.timeout(60000),
    headers:{authorization,'content-type':job.mime,'content-range':'bytes '+start+'-'+(start+length-1)+'/'+job.size},
    body:await object.arrayBuffer()
  });
  if(response.status===308){
    const offset=rangeOffset(response);
    if(offset<=start||offset>job.size)throw Error('YouTube 尚未確認此區段，請重試。');
    return {offset};
  }
  return readCompletion(response,job.size,allowOtherPrivacy);
}
async function readCompletion(response,size,allowOtherPrivacy){
  if(!response.ok)throw Error('上傳至 YouTube 失敗（'+response.status+'）。');
  const data=await response.json();
  if(!/^[a-zA-Z0-9_-]{11}$/.test(data.id||''))throw Error('YouTube 未回傳影片識別碼。');
  if(data.status?.privacyStatus!=='unlisted'&&!allowOtherPrivacy)throw Error('YouTube 未確認影片為不公開，請確認 OAuth 專案的審核狀態。');
  return {offset:size,url:youtubeURL(data.id),privacy:data.status?.privacyStatus??null};
}
export async function authorizedCaptions(env,id){
  const token=await accessToken(env);
  const request=(path)=>fetch('https://www.googleapis.com/youtube/v3/'+path,{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)});
  const response=await request('captions?part=snippet&videoId='+encodeURIComponent(id));
  if(!response.ok)throw Error('此 YouTube 影片的字幕需要頻道授權。可匯入 SRT／VTT。');
  const data=await response.json();
  const tracks=(data.items||[]).filter(t=>t.snippet?.status==='serving');
  const track=tracks.find(t=>/^zh/i.test(t.snippet.language))||tracks[0];
  if(!track)throw Error('無可下載的字幕，可匯入 SRT／VTT。');
  const caption=await request('captions/'+encodeURIComponent(track.id)+'?tfmt=srt');
  if(!caption.ok)throw Error('無法下載此影片的字幕，可匯入 SRT／VTT。');
  return caption.text();
}

export async function hideOwnedVideo(env,id,synthetic){
  if(!/^[a-zA-Z0-9_-]{11}$/.test(id))throw Error('Invalid YouTube video ID');
  const authorization='Bearer '+await accessToken(env);
  const base='https://www.googleapis.com/youtube/v3/videos?part=status';
  const existing=await fetch(base+'&id='+encodeURIComponent(id),{headers:{authorization},signal:AbortSignal.timeout(12000)});
  if(!existing.ok)throw Error('Could not read YouTube privacy');
  const status=(await existing.json()).items?.[0]?.status;
  if(!status||status.privacyStatus==='private')return;
  const fields=Object.fromEntries(['embeddable','license','publicStatsViewable','selfDeclaredMadeForKids','containsSyntheticMedia']
    .filter(k=>typeof status[k]!=='undefined').map(k=>[k,status[k]]));
  const updated=await fetch(base,{method:'PUT',headers:{authorization,'content-type':'application/json'},
    body:JSON.stringify({id,status:{...fields,...(synthetic===undefined?{}:{containsSyntheticMedia:Boolean(synthetic)}),privacyStatus:'private'}}),signal:AbortSignal.timeout(12000)});
  if(!updated.ok)throw Error('Could not set YouTube video to private');
}

export async function youtubeVideoStates(env,ids){
  if(!ids.length)return new Map();
  const authorization='Bearer '+await accessToken(env);
  const query=new URLSearchParams({part:'status,processingDetails,contentDetails',id:ids.join(',')});
  const response=await fetch('https://www.googleapis.com/youtube/v3/videos?'+query,{
    headers:{authorization},signal:AbortSignal.timeout(9000)
  });
  if(!response.ok)throw Error('YouTube 影片狀態暫時無法檢查（'+response.status+'）。');
  return new Map(((await response.json()).items??[]).map(item=>{
    const state=item.status??{}, processing=item.processingDetails?.processingStatus,region=item.contentDetails?.regionRestriction;
    const regionAllowed=!region?.blocked?.includes('TW')&&(!region?.allowed||region.allowed.includes('TW'));
    const playable=state.uploadStatus==='processed'&&(!processing||processing==='succeeded')&&state.embeddable===true&&
      item.contentDetails?.contentRating?.ytRating!=='ytAgeRestricted'&&regionAllowed&&
      ['unlisted','public'].includes(state.privacyStatus);
    const failed=['failed','rejected','deleted'].includes(state.uploadStatus)||['failed','terminated'].includes(processing);
    return [item.id,{playable,failed,privacy:state.privacyStatus}];
  }));
}

