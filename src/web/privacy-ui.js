import {node,button,link,panel,title,showStatus,statusBox,choice,controls} from '/engagement-ui.js';

const requestTypes={access:'查詢、閱覽或取得複製本',correct:'補充或更正',restrict:'停止蒐集、處理或利用',
  delete:'刪除資料或帳號',accessibility:'無障礙問題',other:'其他隱私問題'};
const states={received:'待處理',processing:'處理中',closed:'已結案'};
const options=value=>Object.entries(value);
const formatter=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'medium',timeStyle:'short'});

const policy=`<h2>誰負責，以及蒐集哪些資料</h2>
<p>本平台由 <strong data-operator></strong> 維護。本政策涵蓋回課網站、Android App 和本站的 LINE 助教。</p>
<ul>
  <li>帳號與安全資料包括姓名、電子郵件、身分、密碼雜湊、登入工作階段、登入活動與安全限流紀錄。服務以連線資訊執行安全防護，例如識別大量請求。頭像由使用者自行上傳。</li>
  <li>教師可從修課名單匯入姓名、電子郵件及學號，用於建立或比對帳號及修課資格。初始密碼以雜湊保存。學習服務需要保存修課資格、觀看進度、對話內容與測驗結果。</li>
  <li>教師提供影片、字幕、逐字稿、課程地圖和短片。問題回報可附截圖。隱私與無障礙申請表會保存聯絡電子郵件、申請說明與處理狀態。</li>
</ul>
<h2>誰可以存取，以及資料如何使用</h2>
<p>訪客可看到開放課程的名稱與簡介。登入後依課程設定與角色存取教材。平台使用帳號資料提供登入、修課、續看、問答、測驗、公告、安全維護及使用統計。授課教師可查看自己課程所需的修課資料，管理員依角色處理帳號、服務維護、問題回報及個資申請。</p>
<p>提問預設為私人。學生可逐則分享給授課教師並收回。收回後，該問題會從教師的分享清單與後續摘要移除。教師已另外保存或抄錄的資料需由教師處理。</p>
<h2>受託與外部服務</h2>
<ul>
  <li>網站由 OpenAI Sites 部署，Cloudflare 提供執行環境及資料與檔案儲存。供應商可能在臺灣以外處理資料。</li>
  <li>啟用 Gemini 功能時，Google 會處理提供功能所需的資料，例如問題、近期對話、教材片段或經學生分享的問題。請避免在提問與教材填入不必要的個人資料。</li>
  <li>使用 LINE 助教時，LINE 處理訊息。本站保存綁定所需的 LINE 識別碼和課程設定，並保存學習問答。可在 LINE 助教頁解除綁定。</li>
  <li>播放 YouTube 或前往外部連結時，裝置會與該服務連線。教師選擇同步影片時，YouTube 會處理影片與相關資訊。若已啟用重設密碼郵件，Resend 會處理收件地址與驗證信。</li>
</ul>
<h2>Cookie、保存與刪除</h2>
<p>本站使用登入 Cookie，通常在登入七天後到期，登出會撤銷目前的工作階段。停用 Cookie 會影響登入及需要登入的功能。YouTube 等外部服務可能依各自政策使用儲存技術。</p>
<p>帳號、課程及學習紀錄會在提供服務與處理修課所需期間保存。回報、截圖及申請資料會用於處理案件。隱私與無障礙申請結案滿一年後納入清理。依法保留、處理爭議或維護資安所需的資料，依其用途和保存義務處理。</p>
<h2>行使個人資料權利</h2>
<p>你可以申請查詢、閱覽、取得複製本、補充或更正，以及停止蒐集、處理、利用或刪除個人資料。你也可以在「我的帳號」修正姓名、電子郵件與頭像。若選擇不提供必要資料，對應的登入、修課或回覆功能可能無法提供。</p>
<p>請透過<a href="/support">隱私與無障礙申請</a>送件。管理員會先確認身分與申請範圍，再依適用規定辦理。完整個資請在身分確認後依管理員指引提供。政策更新後會在本頁公布。</p>`;

const terms=`<h2>帳號與課程權限</h2>
<p>使用自己的帳號登入，並妥善保存密碼及啟用碼。課程可由平台開放給已登入會員，或依教師的修課名單授權。課程存取權、教材及公告可能隨課務調整。</p>
<h2>教材、上傳內容與 AI</h2>
<p>上傳影片、字幕、短片或截圖前，請確認具備使用權，並處理畫面中不必要的個人資料。請依授課教師授權使用教材。AI 回覆可能有誤，請用附上的逐字稿和時間碼確認內容。</p>
<h2>支援與爭議處理</h2>
<p>登入後可由「問題回報」查看處理進度。帳號、隱私及無障礙問題也可使用<a href="/support">公開支援表單</a>。個人資料處理方式請見<a href="/privacy">隱私權政策</a>。</p>`;

const accessibility=`<h2>操作方式</h2>
<p>使用 Tab 鍵可以移到「跳至主要內容」，也能依序操作選單、表單與課程內的按鈕。進入課程後，影片控制列提供播放、停格與字幕選項。有逐字稿的站內影片可選用字幕；外部影片的字幕由影片提供者管理。</p>
<p>課程學習地圖可以用鍵盤選擇節點，也有清單提供相同的課程入口。教師可以透過方向鍵移動地圖節點。</p>
<h2>回報使用障礙</h2>
<p>請在<a href="/support?topic=accessibility">無障礙回報</a>說明遇到問題的頁面、操作步驟，以及你使用的裝置或輔助工具。可提出需要的替代教材或操作方式。填寫表單無需登入。</p>`;

export function renderPolicy(root,page,operator){
  const [name,html]={privacy:['隱私權政策',policy],terms:['使用條款',terms],accessibility:['無障礙聲明',accessibility]}[page];
  const article=node('article',null,'panel policy-page');
  article.innerHTML=html;
  const label=article.querySelector('[data-operator]');
  if(label)label.textContent=operator;
  root.replaceChildren(title(name),article);
}

export function renderSupport(root,{api,user,operator}){
  const topic=new URLSearchParams(location.search).get('topic');
  const type=choice('申請類別',options(requestTypes),Object.hasOwn(requestTypes,topic)?topic:'access');
  const email=controls('聯絡電子郵件','email',user?.email||'');
  email.input.required=true;email.input.autocomplete='email';email.input.maxLength=200;
  const info=controls('申請說明','textarea');
  info.input.required=true;info.input.rows=5;info.input.maxLength=1500;
  const help=node('p','請填寫問題或申請範圍。請勿提供密碼、啟用碼、身分證字號或其他無關的資料。','hint');
  help.id='request-help';
  info.input.setAttribute('aria-describedby',help.id);
  const submit=button('送出申請',null,true),status=statusBox();
  const form=node('form',null,'eng-edit-form');
  submit.type='submit';
  const notice=node('p','送出的資料將由 '+operator+' 用於處理申請。');
  notice.append(' 詳見',link('隱私權政策','/privacy'),'。');
  form.append(type.label,email.label,info.label,help,notice,submit,status);
  root.replaceChildren(title('隱私與無障礙申請'),panel('聯絡平台管理員',form));
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try{
      const {id}=await api('/api/privacy-request',{kind:type.input.value,email:email.input.value,details:info.input.value});
      info.input.value='';
      showStatus(status,'申請已收到。請保留案件編號 '+id+'。管理員將透過你提供的電子郵件聯絡。');
    }catch(error){showStatus(status,error.message,true);}
    finally{submit.disabled=false;}
  };
}

export async function renderRequests(root,api){
  const items=node('div',null,'report-list'),more=button('載入更多申請'),status=statusBox();
  more.hidden=true;
  root.replaceChildren(title('隱私與無障礙申請'),panel('申請清單',
    node('p','回覆前請先確認申請人身分。請以聯絡電子郵件告知申請人處理結果，再更新案件狀態。','hint'),items,more,status));
  let next=null;
  function entry(item){
    const card=node('article',null,'report-card'),feedback=statusBox();
    const state=choice('案件 '+item.id+' 的狀態',options(states),item.status);
    const submit=button('儲存狀態',null,true);submit.type='submit';
    const form=node('form',null,'eng-edit-form');form.append(state.label,submit,feedback);
    const email=node('p');email.append('聯絡電子郵件 ',link(item.email,'mailto:'+encodeURIComponent(item.email).replaceAll('%40','@')));
    card.append(node('h3',requestTypes[item.kind]),node('p','收件時間 '+formatter.format(item.created_at),'hint'),
      node('p','案件編號 '+item.id,'hint'),email,node('p',item.details,'plain'),form);
    form.onsubmit=async event=>{
      event.preventDefault();submit.disabled=true;
      try{
        const result=await api('/api/admin/privacy-requests',{id:item.id,status:state.input.value,updated_at:item.updated_at});
        item.updated_at=result.updated_at;
        showStatus(feedback,'處理狀態已儲存。');
      }catch(error){showStatus(feedback,error.message,true);}
      finally{submit.disabled=false;}
    };
    return card;
  }
  async function load(){
    const result=await api('/api/admin/privacy-requests'+(next?'?before='+next:''));
    items.append(...result.items.map(entry));
    if(!items.childElementCount)items.append(node('p','目前沒有申請。','hint'));
    next=result.next;more.hidden=!next;
  }
  more.onclick=async()=>{
    more.disabled=true;
    try{await load();}catch(error){showStatus(status,error.message,true);}
    finally{more.disabled=false;}
  };
  await load();
}
