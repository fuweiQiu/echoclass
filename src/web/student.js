(() => {
  "use strict";
  const app = document.querySelector("#app");
  const state = {
    user: null,
    unread: 0,
    courses: [],
    course: null,
    data: null,
    video: null,
    exchanges: [],
    sessionHistory: [],
    busy: false,
  };
  let generation = 0;
  let returnAfterLogin = "";
  const incoming = new URLSearchParams(location.search);
  let destination = incoming.get("course")
    ? {
        course: incoming.get("course"),
        video: incoming.get("video"),
        time: Math.max(0, Number(incoming.get("t")) || 0),
      }
    : null;
  function openDestination() {
    return destination ? pathCourse(destination.course).slice(1) : null;
  }
  const icons = {
    brand: '<path d="M4 5v14l8-4 8 4V5l-8 4z"/><path d="M12 9v6"/>',
    book: '<path d="M3 4c4-1 6 0 9 2 3-2 5-3 9-2v14c-3-1-6 0-9 2-3-2-6-3-9-2z"/><path d="M12 6v14"/>',
    chat: '<path d="M21 11a8 8 0 0 1-8 8H8l-5 3 1-6a8 8 0 1 1 17-5z"/><path d="M8 10h8m-8 4h5"/>',
    settings:
      '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 4v16m4-11h5m-5 5h5"/>',
    play: '<path d="m8 5 11 7-11 7z"/>',
    user: '<circle cx="12" cy="8" r="3"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    link: '<path d="m9 15 6-6m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    back: '<path d="m15 5-7 7 7 7"/>',
    send: '<path d="m3 4 19 8-19 8 4-8zM7 12h15"/>',
    message: '<path d="M3 5h18v13H8l-5 3z"/><path d="M7 9h10m-10 5h6"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  };
  const ic = (k) =>
    '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24">' +
    (icons[k] || "") +
    "</svg>";
  const e = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (k) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[k],
    );
  const time = (s) => {
    const n = Math.max(0, Math.floor(Number(s) || 0));
    return (
      (n >= 3600 ? Math.floor(n / 3600) + ":" : "") +
      String(Math.floor(n / 60) % 60).padStart(2, "0") +
      ":" +
      String(n % 60).padStart(2, "0")
    );
  };
  const same = (a, b) => String(a) === String(b);
  const pathCourse = (id) => "#course/" + encodeURIComponent(id);
  const safeUrl = (val) => {
    if (!val) return "";
    try {
      const u = new URL(val, location.origin);
      if (
        u.protocol === "https:" ||
        (u.protocol === "http:" && u.origin === location.origin)
      )
        return u.href;
    } catch {}
    return "";
  };
  const yt = (val) => {
    try {
      const u = new URL(val),
        host = u.hostname.toLowerCase();
      const hosts = [
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "www.youtube-nocookie.com",
      ];
      const id =
        host === "youtu.be"
          ? u.pathname.slice(1)
          : hosts.includes(host)
            ? u.searchParams.get("v") ||
              (/^\/(?:embed|shorts|live)\/([^/]+)/.exec(u.pathname) || [])[1]
            : "";
      return /^[\w-]{11}$/.test(id || "") ? id : null;
    } catch {
      return null;
    }
  };
  async function api(url, body) {
    const r = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    let j = {};
    try {
      j = await r.json();
    } catch {}
    if (!r.ok)
      throw Object.assign(Error(
        j.error || j.message || "服務暫時無法使用（" + r.status + "）",
      ),{code:j.code,status:r.status});
    return j;
  }
  function tell(box, message, bad = false) {
    if (!box) return;
    box.textContent = message;
    box.className = bad ? "error" : "success";
    box.hidden = false;
  }
  const isAdminPath = () => /^\/admin\/?$/.test(location.pathname);
  function route() {
    const [page, id, detail] = location.hash.slice(1).split("/");
    let decoded = "";
    let item = "";
    try {
      decoded = decodeURIComponent(id || "");
      item = decodeURIComponent(detail || "");
    } catch {}
    const infoPage=location.pathname.slice(1);
    return { page: page || (["privacy","terms","accessibility","support"].includes(infoPage)?infoPage:
      isAdminPath() ? state.user?.role === "admin" ? "dashboard" : "admin" : state.user ? "dashboard" : "home"), id: decoded, item };
  }
  function isStaff() {
    return ["teacher", "admin"].includes(
      String(state.user?.role).toLowerCase(),
    );
  }
  function nav(current) {
    if (state.user?.mustChangePassword) return '<a href="#profile" class="active" aria-current="page">' +
      ic("user") + '<span class="nav-label">我的帳號</span></a>';
    const links = [
      ["home", "book", state.user?"我的教室":"課程列表"],
      ["line", "chat", "LINE 助教"],
      ["feedback", "message", "問題回報"],
    ];
    if (state.user) links.unshift(["dashboard", "settings", "總覽"]);
    if (state.user?.role==="student") links.splice(2,0,["shorts","play","教學短片"]);
    if (isStaff())
      links.push([
        "manage",
        "settings",
        state.user.role === "admin" ? "系統管理" : "教學管理",
      ]);
    return links
      .map(
        ([id, icon, title]) =>
          '<a href="#' +
          id +
          '" class="' +
          (id === current ? "active" : "") +
          '" ' +
          (id === current ? 'aria-current="page"' : "") +
          ">" +
          ic(icon) +
          '<span class="nav-label">' + title + "</span>" +
          "</a>",
      )
      .join("");
  }
  function shell(page, crumb) {
    app.innerHTML =
      '<div class="layout"><aside class="rail"><a class="brand" href="#home" aria-label="回課 EchoClass 首頁"><span class="mark">' +
      ic("brand") +
      '</span><span>回課<small>EchoClass</small></span></a><nav aria-label="主選單">' +
      nav(page === "course" ? "home" : page) +
      '</nav><div class="railfooter"><a class="lowlink" href="' +
      (state.user ? "#profile" : "#login") +
      '">' +
      ic("user") +
      (state.user ? "我的帳號" : "登入帳號") +
      '</a></div></aside><div class="bodycol"><header class="bar"><span class="crumb">學習空間 ／ ' +
      e(crumb) +
      '</span><div class="account">' +
      (state.user
        ? (state.user.mustChangePassword ? "" : '<a class="notification-link" id="notificationLink" href="#notices">' +
          ic("bell") + '<span class="notification-label">通知</span><span id="notificationCount" class="notification-count" hidden></span></a>') +
          '<a class="accountname" href="#profile" aria-label="我的帳號 · ' + e(state.user.name || state.user.email) + '">' +
          ic("user") + '<span class="account-label">' + e(state.user.name || state.user.email) +
          '</span></a><button id="logout">登出</button>'
        : '<a class="smallbutton" href="#login">' + ic("user") + "登入</a>") +
      '</div></header><main class="content" id="main" tabindex="-1"></main>'+
      '<footer class="site-footer"><nav aria-label="網站資訊"><a href="/privacy">隱私權政策</a><a href="/terms">使用條款</a>'+
      '<a href="/accessibility">無障礙聲明</a><a href="/support">聯絡與申請</a></nav></footer></div></div>';
    document
      .querySelector("#logout")
      ?.addEventListener("click", async (event) => {
        event.currentTarget.disabled = true;
        try {
          await api("/api/logout", {});
          state.user = null;
          state.unread = 0;
          state.sessionHistory = [];
          if (isAdminPath()) location.assign("/admin");
          else if (location.hash === "#home") render();
          else location.hash = "home";
        } catch (err) {
          alert(err.message);
          render();
        }
      });
    updateUnread(state.unread);
    return document.querySelector("#main");
  }
  function updateUnread(count) {
    state.unread = count || 0;
    const badge = document.querySelector("#notificationCount");
    if(!badge)return;
    badge.textContent = state.unread > 99 ? "99+" : String(state.unread);
    badge.hidden = !state.unread;
    document.querySelector("#notificationLink").setAttribute("aria-label","通知，"+state.unread+" 則未讀");
  }
  const heading = (title, desc = "") =>
    '<div class="heading"><h1>' +
    e(title) +
    "</h1>" +
    (desc ? "<p>" + e(desc) + "</p>" : "") +
    "</div>";
  function graphic() {
    return (
      '<div class="graphic" aria-hidden="true"><div class="tape"><span class="play">▶</span></div><div class="wave">' +
      [20, 33, 52, 30, 66, 45, 75, 25, 70, 50, 31, 61, 43, 25]
        .map((n) => '<i style="--h:' + n + '%"></i>')
        .join("") +
      "</div></div>"
    );
  }
  function feature(course) {
    return (
      '<article class="feature"><div class="copy"><span class="eyebrow">' +
      ic("book") +
      (course.open_to_members ? "開放選修" : "我的課程") +
      "</span><h2>" +
      e(course.title) +
      "</h2><p>" +
      e(course.description || "觀看課程影片，從提問回到老師的講解。") +
      '</p><a class="btn lime" href="' +
      pathCourse(course.id) +
      '">' +
      ic("play") +
      "進入教室</a></div>" +
      graphic() +
      "</article>"
    );
  }
  function tile(href, icon, title, desc, extra = "") {
    return (
      '<a class="tile" href="' +
      e(href) +
      '"><span class="symbol ' +
      extra +
      '">' +
      ic(icon) +
      "</span><div><h3>" +
      e(title) +
      "</h3><p>" +
      e(desc) +
      "</p></div></a>"
    );
  }
  async function home(root, token) {
    const result = await api("/api/courses");
    if (token !== generation) return;
    state.courses = result.courses || [];
    const publicCourses=state.courses.filter(c=>c.open_to_members);
    const enrolled=state.courses.filter(c=>!c.open_to_members);
    const featured=enrolled[0]||publicCourses[0];
    const makeTiles=courses=>courses.map(c=>tile(pathCourse(c.id),"book",c.title,c.description||"進入課程")).join("");
    const extraDemos=publicCourses.filter(c=>c.id!==featured?.id);
    const androidDownload = navigator.userAgent.includes("EchoClassAndroid/") ? "" :
      '<a class="smallbutton android-download" href="https://github.com/fuweiQiu/echoclass/releases/download/android-v1.0.0/EchoClass-Android.apk">' +
      ic("download") + '下載 Android App</a>';
    root.innerHTML='<div class="classrooms-heading">'+
      heading(state.user?"我的教室":"課程列表",state.user?"選擇課程，繼續觀看影片或向教材提問。":"瀏覽課程簡介。登入後即可進入開放選修的教室。")+
      androidDownload+'</div>'+
      (featured?feature(featured):'<p class="notice">目前沒有可用課程。</p>')+
      (enrolled.length>1?'<div class="sectionhead"><h2>我的其他課程</h2></div><div class="tiles">'+makeTiles(enrolled.slice(1))+'</div>':"")+
      (extraDemos.length?'<div class="sectionhead"><h2>'+ (state.user?"開放選修課程":"其他課程") +'</h2></div><div class="tiles">'+makeTiles(extraDemos)+'</div>':"")+
      '<div class="sectionhead"><h2>學習工具</h2></div><div class="quickgrid">' +
      tile(
        "#line",
        "chat",
        "LINE 課程助教",
        "將帳號連結到 LINE，從手機聊天室詢問教材。",
      ) +
      tile(
        "#feedback",
        "message",
        "公告與問題回報",
        "查看課程平台公告，回報使用情形。",
        "ochre",
      ) +
      "</div>";
  }
  function player(url, start = 0, autoplay = false, tracked = false, captions) {
    const src = safeUrl(url);
    if (!src) return '<p class="notice">這支影片尚未提供播放來源。</p>';
    const id = yt(src);
    if (id)
      return (
        '<iframe class="media" title="課程影片播放器" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen src="https://www.youtube-nocookie.com/embed/' +
        e(id) +
        "?playsinline=1&amp;start=" +
        Math.floor(start) +
        "&amp;autoplay=" +
        (autoplay ? 1 : 0) +
        (tracked ? '&amp;enablejsapi=1&amp;origin=' + encodeURIComponent(location.origin) : '') +
        '"></iframe>'
      );
    const subtitle=safeUrl(captions||"");
    return (
      '<video class="media" controls playsinline preload="metadata" src="' +
      e(src) +
      '">'+(subtitle?'<track kind="captions" srclang="zh-TW" label="繁體中文" src="'+e(subtitle)+'">':'')+'</video>'
    );
  }
  let stopPlayback,stopChat;
  async function coursePage(root) {
    const d=state.data, course=state.course;
    const signedIn=!!state.user;
    const tracked=signedIn&&state.user.role==="student";
    const [{mountChat,trackPlayback},quizModule,feedbackModule]=await Promise.all([
      import("/learning-ui.js"),tracked?import("/quiz-ui.js"):null,tracked?import("/feedback-ui.js"):null
    ]);
    if(!root.isConnected||d!==state.data)return;
    const example={"demo":"主鍵和外鍵有什麼差別？","demo-statistics":"中位數是什麼？","demo-python":"字典怎麼用？","demo-media":"如何交叉查證？"}[course.id];
    root.innerHTML =
      '<a class="backlink" href="#home">'+ic("back")+'返回我的教室</a>'+heading(course.title,course.description)+
      (d.course?.teacher_name?'<p class="hint">授課教師 · '+e(d.course.teacher_name)+'</p>':'')+
      (tracked?'<p><a class="btn secondary" href="#line/'+encodeURIComponent(course.id)+'">'+ic("chat")+' 用 LINE 詢問這門課</a></p>':'')+
      '<div class="classgrid"><div><section class="panel"><div id="player"></div><div class="videotitle"><h2 id="vidtitle"></h2><span class="hint" id="watchStatus"></span></div><div id="progressAlert" role="status" hidden></div></section>'+
      ((d.learningMap||d.videos.length)?'<section class="panel classroom-map"><h2>課程學習地圖</h2><div id="learningMap"></div></section>':'')+
      (tracked?'<section class="panel" id="courseQuiz" hidden><div class="split"><div><h2>影片小測驗</h2><p class="hint" id="quizState" aria-live="polite"></p></div><button type="button" class="smallbutton" id="quizOpen"></button></div></section>':'')+
      '<section class="panel" id="questions"><h2>'+ic("chat")+' 課程問答</h2><p class="hint" id="questionHelp">每則最多 50 字。點選回答附上的時間即可回到影片。請避免在問題中填寫個人資料。</p>'+
      (tracked?'<div id="questionSharing"></div>':'')+'<div id="chat" class="chat" aria-live="polite"></div>'+
      '<form class="ask" id="ask"><label>你的問題<textarea name="question" rows="2" aria-describedby="questionHelp" placeholder="'+e(example?'例如：'+example:'輸入與這門課有關的問題')+'" required></textarea></label><button class="btn">'+ic("send")+'送出</button></form><div id="askStatus" role="status" hidden></div></section></div>'+
      '<div><section class="panel lessonrail"><div class="split"><h2>教室章節</h2><span class="hint">'+d.videos.length+' 部影片</span></div><div id="lessonList" class="lessonlist"></div>'+
      (tracked?'<p class="hint" id="progressText"></p><div class="progressbar" aria-hidden="true"><i id="progressBar"></i></div>':
       (!signedIn?'<p class="hint"><a href="#login">登入正式學生帳號</a>可儲存學習進度。</p>':""))+
      '</section><section class="panel shorts"><h2>複習短片</h2><div id="shorts"></div></section></div></div>';
    const area=root.querySelector("#player");
    const chapters=d.chapters||[];
    const lessonList=root.querySelector("#lessonList");
    const videos=new Map(d.videos.map(video=>[video.id,video]));
    const lessons=chapters.flatMap(chapter=>chapter.lessons);
    const chapterControls=[];
    const lessonControls=new Map();
    let chosen,chosenLesson;
    for(const chapter of chapters){
      const group=document.createElement("details");
      group.className="classroom-chapter";
      group.open=chapterControls.length===0;
      const label=document.createElement("summary");
      label.textContent=chapter.title;
      group.append(label);
      for(const lesson of chapter.lessons){
        const video=videos.get(lesson.videoId);
        if(!video){
          const placeholder=document.createElement("p");
          placeholder.className="classroom-unavailable";
          placeholder.innerHTML='<strong>'+e(lesson.title)+'</strong><small>尚未有影片</small>';
          group.append(placeholder);
          continue;
        }
        const control=document.createElement("button");
        control.type="button";
        control.innerHTML=ic("play")+'<span>'+e(lesson.title)+(tracked?'<small class="lesson-quiz-status"></small>':'')+
          '</span><span class="lesson-complete" hidden>'+ic("check")+'</span>';
        control.onclick=()=>choose(video,lesson.start||undefined,false,lesson);
        lessonControls.set(lesson,control);
        group.append(control);
      }
      if(!chapter.lessons.length)group.insertAdjacentHTML("beforeend",'<p class="classroom-unavailable">尚未有影片</p>');
      chapterControls.push({group,chapter});
      lessonList.append(group);
    }
    const showQuiz=quizModule?.mountQuiz(root,{course:course.id,api,onSource,onQuestion(){
      const question=root.querySelector("#ask textarea");
      question.scrollIntoView({behavior:"smooth",block:"center"});
      question.focus({preventScroll:true});
    },onStatus(video,status){if(root.isConnected){d.quiz[video]=status;drawList();}}});
    const quizPanel=root.querySelector("#courseQuiz");
    if(quizPanel)root.querySelector("#quizOpen").onclick=()=>{if(chosen)showQuiz(chosen,d.quiz[chosen.id]);};
    function drawList(){
      for(const [lesson,control] of lessonControls){
        const active=lesson===chosenLesson;
        control.classList.toggle("active",active);
        if(active)control.setAttribute("aria-current","true");else control.removeAttribute("aria-current");
        control.querySelector(".lesson-complete").hidden=!d.progress.includes(lesson.videoId);
        if(tracked)control.querySelector(".lesson-quiz-status").textContent=quizModule.quizLabel(d.quiz[lesson.videoId]);
      }
      const label=root.querySelector("#progressText");
      if(label){
        label.textContent="已完成 "+d.progress.length+" / "+d.videos.length+" 部";
        root.querySelector("#progressBar").style.width=(d.progress.length/Math.max(1,d.videos.length)*100)+"%";
      }
      if(chosen&&tracked){
        const stored=d.watch[chosen.id];
        const watched=root.querySelector("#watchStatus");
        watched.textContent=d.progress.includes(chosen.id)?"已完成":stored?.percent?"已觀看 "+Math.min(79,Math.floor(stored.percent))+"%":"觀看達 80% 即記為完成";
      }
      if(quizPanel){
        quizPanel.hidden=!chosen;
        const status=d.quiz[chosen?.id];
        const canOpen=chosen&&(d.progress.includes(chosen.id)||status==='passed'||status==='failed');
        const entry=root.querySelector("#quizOpen");
        root.querySelector("#quizState").textContent=quizModule.quizLabel(status)+(canOpen?'':' · 播放完影片後開始');
        entry.hidden=!canOpen;
        entry.textContent=status==='passed'?'查看測驗結果':status==='failed'?'查看或重做測驗':'開啟測驗';
      }
    }
    function choose(video,start,auto=false,lesson){
      stopPlayback?.();stopPlayback=null;chosen=video;
      chosenLesson=lesson||(chosenLesson?.videoId===video?.id?chosenLesson:lessons.find(item=>item.videoId===video?.id));
      const activeChapter=chapterControls.find(item=>item.chapter.lessons.includes(chosenLesson));
      if(activeChapter)activeChapter.group.open=true;
      else if(!video&&chapterControls.length)chapterControls[0].group.open=true;
      root.querySelector("#vidtitle").textContent=video?.title||"尚未有影片";
      if(!video){area.replaceChildren();drawList();return;}
      const resume=start===undefined&&tracked&&!d.progress.includes(video.id)?d.watch[video.id]?.position||0:0;
      const seek=start??resume;
      area.innerHTML=player(video.url,seek,auto,tracked,video.captions);
      const native=area.querySelector("video");
      if(native){
        native.addEventListener("loadedmetadata",()=>{
          native.currentTime=Math.min(seek,Number.isFinite(native.duration)?native.duration:seek);
          if(auto)native.play().catch(()=>{});
        },{once:true});
      }
      const alert=root.querySelector("#progressAlert");
      alert.hidden=true;
      if(resume>=1)tell(alert,"已回到上次觀看位置 "+time(resume)+"。");
      let playbackEnded=false;
      const offerQuiz=()=>{
        if(playbackEnded&&root.isConnected&&chosen===video&&d.progress.includes(video.id))
          showQuiz(video,d.quiz[video.id],true);
      };
      if(tracked)stopPlayback=trackPlayback(area,course.id,video.id,outcome=>{
        d.watch[video.id]={position:outcome.position,percent:outcome.percent};
        const justCompleted=outcome.completed&&!d.progress.includes(video.id);
        if(justCompleted)d.progress.push(video.id);
        if(root.isConnected){
          if(justCompleted)drawList();
          else if(chosen?.id===video.id)root.querySelector("#watchStatus").textContent=outcome.completed?"已完成":"已觀看 "+Math.min(79,Math.floor(outcome.percent||0))+"%";
          offerQuiz();
        }
      },message=>{if(root.isConnected&&chosen?.id===video.id)tell(alert,message,true);},()=>{
        playbackEnded=true;
        offerQuiz();
      });
      drawList();
    }
    const initial=destination&&same(destination.course,course.id)?destination:null;
    const firstLesson=lessons.find(lesson=>videos.has(lesson.videoId));
    choose(videos.get(initial?.video)||videos.get(firstLesson?.videoId)||d.videos[0],
      videos.has(initial?.video)?initial?.time:firstLesson?.start||undefined);
    if(initial)destination=null;
    function onSource(source){
      const video=videos.get(source.video_id);
      if(!video)return false;
      choose(video,Math.max(0,Number(source.start)||0),true,source.lesson);
      area.scrollIntoView({behavior:"smooth",block:"center"});
      return true;
    }
    const shareControl=feedbackModule?.createQuestionShareControls(root,{course:course.id,api,available:d.questionSharing?.available});
    stopChat=mountChat(root,{course:course.id,signedIn,api,shareControl,onSource(source){
      if(!onSource(source))tell(root.querySelector("#askStatus"),"這段引用的來源影片已下架。",true);
    }});
    const map=root.querySelector("#learningMap");
    if(map)void import("/classroom-graph.js").then(({renderLearningMap})=>{
      if(map.isConnected)renderLearningMap(map,d.learningMap,d.videos,item=>onSource({
        video_id:item.videoId,start:item.start,
        lesson:lessons.find(lesson=>lesson.id===item.id&&lesson.videoId===item.videoId),
      }));
    }).catch(()=>{if(map.isConnected)map.textContent="暫時無法載入學習地圖。";});
    if(shareControl)feedbackModule.mountStudentQuestionSharing(root.querySelector("#questionSharing"),{
      api,course:course.id,shareControl,reason:d.questionSharing?.available?"":d.questionSharing?.reason
    });
    const shorts=root.querySelector("#shorts");
    const wall="#shorts/"+encodeURIComponent(course.id);
    shorts.innerHTML=d.shorts.length?
      d.shorts.map(v=>'<article><h3>'+e(v.title)+'</h3><a class="btn secondary" href="'+wall+'/'+encodeURIComponent(v.id)+'">播放短片</a></article>').join(""):
      '<p class="hint">教師發布的複習短片會顯示在這裡。</p>';
    if(tracked)shorts.insertAdjacentHTML("beforeend",'<p><a href="'+wall+'">查看這門課的短片</a></p>');
  }
  async function course(root, id, token) {
    const [list, d] = await Promise.all([
      api("/api/courses"),
      api("/api/course?id=" + encodeURIComponent(id)),
    ]);
    if (token !== generation) return;
    state.courses = list.courses || [];
    state.course = state.courses.find((c) => same(c.id, id)) ||
      d.course || {
        id,
        title: same(id, "demo") ? "主鍵與外鍵" : "課程教室",
        description: "",
      };
    state.data = {
      ...d,
      videos: d.videos || [],
      progress: d.progress || [],
      quiz: d.quiz || {},
      shorts: d.shorts || [],
    };
    state.data.watch=d.watch||{};
    await coursePage(root);
  }
  async function syncIdentity() {
    const me = await api("/api/me");
    state.user = me.user;
    state.unread = me.unread || 0;
    state.resetEnabled = me.resetEnabled;
    state.privacyOperator = me.privacyOperator;
  }
  function auth(root, page) {
    const setup = page === "setup", reg = page === "register", admin = page === "admin";
    const newUser = reg || setup;
    const title = admin ? "管理員登入" : setup ? "建立管理員帳號" : reg ? "註冊學生帳號" : "登入回課";
    root.innerHTML = '<section class="auth panel">' +
      heading(title, admin ? "此入口僅供管理員使用。" : setup ? "輸入部署者提供的初始化憑證。" : reg ? "完成註冊後，即可由教師加入修課名單。" : "") +
      '<form id="authform">' +
      (setup ? '<label>初始化憑證<input class="field" type="password" name="token" required autocomplete="off"></label>' : "") +
      (newUser ? '<label>姓名<input class="field" name="name" maxlength="80" autocomplete="name" required></label>' : "") +
      (!newUser && !admin ? '<label>登入身分<select class="field" name="role"><option value="student">學生</option><option value="teacher">教師</option></select></label>' : "") +
      '<label>電子郵件<input class="field" name="email" type="email" autocomplete="' +
      (newUser ? 'email' : 'username') + '" autocapitalize="none" spellcheck="false" required maxlength="200"></label>' +
      '<label>密碼<input class="field" name="password" type="password" maxlength="160" ' +
      (newUser ? 'minlength="8" autocomplete="new-password"' : 'autocomplete="current-password"') + ' required></label>' +
      (!newUser?'<div id="activateFields" hidden><label>一次性啟用碼<input class="field" name="activation" maxlength="128" autocomplete="one-time-code" disabled></label>'+
        '<label>新密碼<input class="field" name="newPassword" type="password" minlength="8" maxlength="160" autocomplete="new-password" disabled></label></div>':'')+
      (newUser?'<p class="hint">請先閱讀<a href="/privacy">隱私權政策</a>及<a href="/terms">使用條款</a>。姓名與電子郵件會用於帳號和修課服務。</p>':'')+
      '<button class="btn">' + (setup ? "建立管理員" : reg ? "建立帳號" : "登入") + '</button></form>' +
      '<div role="status" id="authStatus" hidden></div><p class="hint">' +
      (newUser ? '<a href="' + (setup ? "/admin" : "/#login") + '">返回登入</a>' :
        '<a href="#forgot">忘記密碼？</a>' + (admin ? ' · <a href="/#login">學生與教師登入</a>' : ' · <a href="/#register">註冊學生帳號</a> · <a href="/admin">管理員入口</a>')) +
      '</p></section>';
    const form = root.querySelector("form");
    const fields=form.querySelector("#activateFields");
    function activation(visible){
      fields.hidden=!visible;
      const inputs=fields.querySelectorAll("input");
      for(const field of inputs){field.disabled=!visible;field.required=visible;if(!visible)field.value="";}
      form.querySelector("button").textContent=visible?"啟用並登入":"登入";
      if(visible)inputs[0].focus();
    }
    if(fields)for(const control of [form.elements.email,form.elements.role]){
      control?.addEventListener("input",()=>{if(!fields.hidden)activation(false);});
    }
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        const input = Object.fromEntries(new FormData(form));
        const action = admin ? "admin/login" : setup ? "bootstrap" : reg ? "register" : "login";
        await api("/api/" + action, input);
        if (!root.isConnected) return;
        await syncIdentity();
        const next = state.user?.mustChangePassword ? "profile" : returnAfterLogin || openDestination() || "dashboard";
        if(!state.user?.mustChangePassword)returnAfterLogin="";
        if (setup) location.assign("/admin#dashboard");
        else location.hash = next;
      } catch (err) {
        if(fields&&fields.hidden&&err.code==="ACCOUNT_ACTIVATION_REQUIRED")activation(true);
        tell(root.querySelector("#authStatus"), err.message, true);
      } finally { button.disabled = false; }
    };
  }
  function forgot(root) {
    root.innerHTML = '<section class="auth panel">' + heading("重設密碼", "驗證碼為六位數，寄出後 10 分鐘內有效。") +
      (!state.resetEnabled ? '<p class="notice">目前以人工方式協助重設密碼。請透過<a href="/support?topic=other">聯絡與申請表單</a>聯絡管理員。</p>' :
      '<form id="resetRequest"><label>登入用的 Email<input class="field" name="email" type="email" autocomplete="email" required></label><button class="btn" type="submit">寄送驗證碼</button></form>' +
      '<form id="resetConfirm" hidden><label>六位數驗證碼<input class="field" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>' +
      '<label>新密碼<input class="field" type="password" name="password" minlength="8" maxlength="160" autocomplete="new-password" required></label>' +
      '<button class="btn" type="submit">重設密碼</button></form>') +
      '<div id="resetStatus" role="status" hidden></div><p><a href="' + (isAdminPath() ? "/admin" : "/#login") + '">返回登入</a></p></section>';
    const request = root.querySelector("#resetRequest");
    const confirm = root.querySelector("#resetConfirm");
    const status = root.querySelector("#resetStatus");
    if (!request) return;
    let requestedEmail = "";
    request.onsubmit = async (event) => {
      event.preventDefault();
      const button = request.querySelector("button");
      button.disabled = true;
      const email = request.elements.email.value;
      try {
        await api("/api/password/request", {email});
        requestedEmail = email;
        confirm.hidden = false;
        tell(status,"若此 Email 為可用帳號，請查看信箱。再次寄送請間隔至少一分鐘。");
      } catch(err){ tell(status,err.message,true); }
      finally {button.disabled=false;}
    };
    confirm.onsubmit = async (event) => {
      event.preventDefault();
      const button = confirm.querySelector("button");
      button.disabled = true;
      try {
        await api("/api/password/confirm", {email:requestedEmail,...Object.fromEntries(new FormData(confirm))});
        confirm.hidden = true;
        request.hidden = true;
        tell(status,"密碼已重設，請使用新密碼登入。");
      } catch(err){tell(status,err.message,true);}
      finally {button.disabled=false;}
    };
  }
  async function profile(root) {
    const role = {student:"學生",teacher:"教師",admin:"管理員"}[state.user.role];
    const {user,hasAvatar} = await api("/api/account");
    if (!root.isConnected) return;
    root.innerHTML = heading("我的帳號") + (user.mustChangePassword ? '<p class="notice">請設定至少 8 字元的新密碼，即可使用課程與其他功能。</p>' : "") + '<section class="auth panel"><h2>' + role + '資料</h2>' +
      '<form id="profileForm"><label>姓名<input class="field" name="name" maxlength="80" autocomplete="name" required value="' + e(user.name) + '"></label>' +
      '<label>Email<input class="field" name="email" type="email" maxlength="200" autocomplete="email" required value="' + e(user.email) + '"></label>' +
      '<label>目前密碼（更改 Email 或密碼時必填）<input class="field" name="currentPassword" type="password" maxlength="160" autocomplete="current-password"></label>' +
      '<label>新密碼（留白沿用原密碼）<input class="field" name="newPassword" type="password" minlength="8" maxlength="160" autocomplete="new-password"></label>' +
      '<button class="btn">儲存個人資料</button></form><p id="profileStatus" role="status" hidden></p></section>' +
      '<section class="auth panel"><h2>我的頭像</h2>' +
      '<img id="avatarPreview" alt="目前頭像" width="100" height="100" '+(hasAvatar?'src="/api/account/avatar"':'hidden')+'>' +
      '<form id="avatarForm"><label>選擇圖片（PNG、JPEG、WebP，最多 1 MiB）<input class="field" name="avatar" type="file" accept="image/png,image/jpeg,image/webp" required></label><button class="btn">上傳頭像</button></form>'+
      '<button type="button" id="removeAvatar" class="smallbutton" '+(hasAvatar?'':'hidden')+'>移除頭像</button><p id="avatarStatus" role="status" hidden></p></section>'+
      '<section class="panel"><h2>隱私與資料權利</h2><p><a href="/support">申請閱覽、更正或刪除個人資料</a></p></section>';
    const pForm=root.querySelector("#profileForm");
    pForm.onsubmit=async event=>{
      event.preventDefault();
      const b=pForm.querySelector("button"),status=root.querySelector("#profileStatus");
      b.disabled=true;
      try{
        const {user:updated}=await api("/api/account",Object.fromEntries(new FormData(pForm)));
        state.user=updated;pForm.elements.currentPassword.value="";pForm.elements.newPassword.value="";
        const name=document.querySelector(".accountname");if(name)name.textContent=updated.name;
        tell(status,"個人資料已儲存。");
        if(user.mustChangePassword&&!updated.mustChangePassword){
          location.hash=returnAfterLogin||openDestination()||"home";
          returnAfterLogin="";
        }
      }catch(err){tell(status,err.message,true);}
      finally{b.disabled=false;}
    };
    const aForm=root.querySelector("#avatarForm");
    const remove=root.querySelector("#removeAvatar"),avatarStatus=root.querySelector("#avatarStatus");
    remove.onclick=async()=>{
      remove.disabled=true;
      try{
        const response=await fetch("/api/account/avatar",{method:"DELETE"});
        if(!response.ok)throw Error((await response.json()).error);
        const preview=root.querySelector("#avatarPreview");preview.removeAttribute("src");preview.hidden=true;
        remove.hidden=true;aForm.elements.avatar.focus();
        tell(avatarStatus,"頭像已移除。");
      }catch(err){tell(avatarStatus,err.message,true);}
      finally{remove.disabled=false;}
    };
    aForm.onsubmit=async event=>{
      event.preventDefault();
      const b=aForm.querySelector("button"),status=root.querySelector("#avatarStatus");
      const file=aForm.elements.avatar.files[0];
      if(!file)return;
      if(file.size>1048576){tell(status,"頭像最大 1 MiB。",true);return;}
      b.disabled=true;
      try{
        const response=await fetch("/api/account/avatar",{method:"POST",headers:{"Content-Type":file.type},body:file});
        if(!response.ok)throw Error((await response.json()).error);
        const preview=root.querySelector("#avatarPreview");preview.src="/api/account/avatar?v="+Date.now();preview.hidden=false;
        remove.hidden=false;
        aForm.reset();tell(status,"頭像已更新。");
      }catch(err){tell(status,err.message,true);}
      finally{b.disabled=false;}
    };
  }
  const publicViews=new Set(["home","login","admin","register","setup","forgot","privacy","terms","accessibility","support"]);
  const policyViews=new Set(["privacy","terms","accessibility","support"]);
  function loginGate(root,page){
    const message=page==="course"?"請先登入才能進入教室":"請先登入回課";
    root.innerHTML=heading(message)+
      '<section class="panel"><p>登入後可使用教材、觀看進度和其他學習功能。</p><div class="entry-actions">'+
      '<a class="btn" href="#login">登入後繼續</a><a class="btn secondary" href="/#home">返回課程列表</a></div></section>';
    root.querySelector('a[href="#login"]').onclick=()=>{returnAfterLogin=location.hash.slice(1);};
  }
  async function render(focusPage=true) {
    stopPlayback?.();stopPlayback=null;stopChat?.();stopChat=null;
    const token = ++generation;
    let { page, id, item } = route();
    if (state.user?.mustChangePassword&&!policyViews.has(page)) page = "profile";
    const titles = {
      home: state.user?"我的教室":"課程列表",
      course: "課程教室",
      manage: "教學管理",
      line: "LINE 助教",
      login: "登入",
      register: "註冊",
      admin: "管理員登入",
      forgot: "重設密碼",
      setup: "初始化",
      feedback: state.user?.role==="admin"?"問題回報處理":"問題回報",
      shorts: "教學短片",
      profile: "我的帳號",
      dashboard: "總覽",
      notices: "站內通知",
      users: "使用者管理",
      privacy: "隱私權政策",
      terms: "使用條款",
      accessibility: "無障礙聲明",
      support: "隱私與無障礙申請",
      requests: "隱私與無障礙申請管理",
    };
    document.title = (titles[page] || "我的教室") + "｜回課 EchoClass";
    const root = shell(page, titles[page] || "我的教室");
    root.innerHTML = '<p role="status">載入中…</p>';
    window.scrollTo(0, 0);
    try {
      if (!state.user&&Object.hasOwn(titles,page)&&!publicViews.has(page)) loginGate(root,page);
      else if (policyViews.has(page)) {
        const ui=await import("/privacy-ui.js");
        if(!root.isConnected)return;
        const operator=state.privacyOperator||"回課 EchoClass 專案團隊";
        if(page==="support")ui.renderSupport(root,{api,user:state.user,operator});
        else ui.renderPolicy(root,page,operator);
      }
      else if (page === "requests" && state.user?.role === "admin") {
        const {renderRequests}=await import("/privacy-ui.js");
        if(root.isConnected)await renderRequests(root,api);
      }
      else if (["login", "register", "setup", "admin"].includes(page)) auth(root, page);
      else if (page === "forgot") forgot(root);
      else if (page === "course") await course(root, id || "demo", token);
      else if (page === "line") {
        const {renderLine}=await import("/engagement-ui.js");
        const chosen=id?(await api("/api/course?id="+encodeURIComponent(id))).course:null;
        if(root.isConnected)await renderLine(root,{api,user:state.user,course:chosen});
      }
      else if (page === "dashboard" && state.user) {
        const {renderDashboard}=await import("/engagement-ui.js");
        if(root.isConnected)await renderDashboard(root,api);
      }
      else if (page === "notices" && state.user) {
        const {renderNotices}=await import("/engagement-ui.js");
        if(root.isConnected)await renderNotices(root,{api,user:state.user,updateUnread});
      }
      else if (page === "users" && state.user?.role==="admin") {
        const {renderUsers}=await import("/engagement-ui.js");
        if(root.isConnected)await renderUsers(root,api,state.user);
      }
      else if (page === "feedback") {
        const {renderReports}=await import("/reports-ui.js");
        if(root.isConnected)await renderReports(root,{api,user:state.user});
      }
      else if (page === "shorts") {
        const {renderShortWall}=await import("/short-ui.js");
        if(root.isConnected)await renderShortWall(root,{api,user:state.user,course:id,clipId:item});
      }
      else if (page === "manage" && isStaff()) {
        root.innerHTML =
          heading(state.user.role === "admin" ? "系統管理" : "教學管理") +
          '<div id="manage"></div>';
        if (typeof window.renderManage !== "function")
          throw Error("教學管理介面未載入");
        await window.renderManage(root.querySelector("#manage"), state.user, {courseId:id,shortId:item,api});
      } else if (page === "profile" && state.user) await profile(root);
      else if (page === "manage") auth(root, isAdminPath() ? "admin" : "login");
      else await home(root, token);
    } catch (err) {
      if (token !== generation) return;
      if(err.status===401&&!publicViews.has(page)){
        state.user=null;
        loginGate(shell(page,titles[page]),page);
        return;
      }
      root.innerHTML =
        '<div class="panel"><h1>無法載入這個頁面</h1><p class="error" role="alert">' +
        e(err.message) +
        '</p><button type="button" class="btn">重試</button> <a class="btn secondary" href="#home">回到教室</a></div>';
      root.querySelector("button").onclick = render;
    } finally {
      if(focusPage&&root.isConnected&&document.activeElement===document.body){
        const heading=root.querySelector("h1")||root;
        heading.tabIndex=-1;
        heading.focus({preventScroll:true});
      }
    }
  }
  addEventListener("hashchange", render);
  document.querySelector(".skip").addEventListener("click",event=>{
    const main=document.querySelector("#main");
    if(!main)return;
    event.preventDefault();
    main.focus();
    main.scrollIntoView({block:"start"});
  });
  document.addEventListener("visibilitychange",async()=>{
    const user=state.user;
    if(document.visibilityState!=="visible"||!user||user.mustChangePassword)return;
    try{
      const me=await api("/api/me");
      if(state.user===user&&me.user?.id===user.id)updateUnread(me.unread);
    }catch{}
  });
  async function init() {
    try {
      await syncIdentity();
    } catch {}
    if (destination && !location.hash) {
      const page = openDestination();
      history.replaceState(
        null,
        "",
        location.pathname + location.search + "#" + page,
      );
    }
    await render(false);
  }
  init();
})();
