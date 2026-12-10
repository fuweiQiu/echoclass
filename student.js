(() => {
  "use strict";
  const app = document.querySelector("#app");
  const state = {
    user: null,
    lineEnabled: false,
    courses: [],
    course: null,
    data: null,
    video: null,
    exchanges: [],
    sessionHistory: [],
    busy: false,
  };
  let generation = 0;
  const incoming = new URLSearchParams(location.search);
  let destination = incoming.get("course")
    ? {
        course: incoming.get("course"),
        video: incoming.get("video"),
        time: Math.max(0, Number(incoming.get("t")) || 0),
      }
    : null;
  function openDestination() {
    return destination && (same(destination.course, "demo") || state.user)
      ? pathCourse(destination.course).slice(1)
      : null;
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
      throw Error(
        j.error || j.message || "服務暫時無法使用（" + r.status + "）",
      );
    return j;
  }
  function tell(box, message, bad = false) {
    if (!box) return;
    box.textContent = message;
    box.className = bad ? "error" : "success";
    box.hidden = false;
  }
  function route() {
    const [page, id] = location.hash.slice(1).split("/");
    let decoded = "";
    try {
      decoded = decodeURIComponent(id || "");
    } catch {}
    return { page: page || "home", id: decoded };
  }
  function isStaff() {
    return ["teacher", "admin"].includes(
      String(state.user?.role).toLowerCase(),
    );
  }
  function nav(current) {
    const links = [
      ["home", "book", "我的教室"],
      ["line", "chat", "LINE 助教"],
      ["feedback", "message", "公告與回報"],
    ];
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
          title +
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
        ? '<a class="accountname" href="#profile">' +
          e(state.user.name || state.user.email) +
          '</a><button id="logout">登出</button>'
        : '<a class="smallbutton" href="#login">' + ic("user") + "登入</a>") +
      '</div></header><main class="content" id="main" tabindex="-1"></main></div></div>';
    document
      .querySelector("#logout")
      ?.addEventListener("click", async (event) => {
        event.currentTarget.disabled = true;
        try {
          await api("/api/logout", {});
          state.user = null;
          state.sessionHistory = [];
          if (location.hash === "#home") render();
          else location.hash = "home";
        } catch (err) {
          alert(err.message);
          render();
        }
      });
    return document.querySelector("#main");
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
      (same(course.id, "demo") ? "公開示範課程" : "我的課程") +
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
    const selected = state.courses.find((c) => !same(c.id, "demo")) ||
      state.courses[0] || {
        id: "demo",
        title: "主鍵與外鍵",
        description: "用資料庫課程練習觀看影片、提問與跳轉片段。",
      };
    const others = state.courses.filter((c) => !same(c.id, selected.id));
    if (!same(selected.id, "demo") && !others.some((c) => same(c.id, "demo")))
      others.push({
        id: "demo",
        title: "公開示範教室",
        description: "體驗主鍵與外鍵課程",
      });
    root.innerHTML =
      heading(
        "我的教室",
        state.user
          ? "選擇課程，繼續觀看影片或向教材提問。"
          : "先進入示範課體驗，登入後即可查看修習的課程。",
      ) +
      feature(selected) +
      (others.length
        ? '<div class="sectionhead"><h2>其他課程</h2></div><div class="tiles">' +
          others
            .map((c) =>
              tile(
                pathCourse(c.id),
                "book",
                c.title,
                c.description || "進入課程",
              ),
            )
            .join("") +
          "</div>"
        : "") +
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
  function player(url, start = 0, autoplay = false) {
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
        '"></iframe>'
      );
    return (
      '<video class="media" controls playsinline preload="metadata" src="' +
      e(src) +
      '"></video>'
    );
  }
  function coursePage(root) {
    const d = state.data,
      course = state.course,
      registration = !!state.user;
    root.innerHTML =
      '<a class="backlink" href="#home">' +
      ic("back") +
      "返回我的教室</a>" +
      heading(course.title, course.description) +
      '<div class="classgrid"><div><section class="panel"><div id="player"></div><div class="videotitle"><h2 id="vidtitle"></h2><button id="complete" class="smallbutton" hidden></button></div><div id="progressAlert" role="status" hidden></div></section><section class="panel" id="questions"><h2>' +
      ic("chat") +
      ' 課程問答</h2><p class="hint">用自己的話提問。點選回答附上的時間，即可回到影片。</p><div id="chat" class="chat" aria-live="polite"></div><form class="ask" id="ask"><label>你的問題<textarea name="question" rows="2" maxlength="300" placeholder="例如：這堂課怎麼解釋主鍵？" required></textarea></label><button class="btn">' +
      ic("send") +
      '送出</button></form><div id="askStatus" role="status" hidden></div></section></div><div><section class="panel lessonrail"><div class="split"><h2>課程影片</h2><span class="hint">' +
      d.videos.length +
      ' 部</span></div><div id="lessonList" class="lessonlist"></div>' +
      (registration
        ? '<p class="hint" id="progressText"></p><div class="progressbar" aria-hidden="true"><i id="progressBar"></i></div>'
        : '<p class="hint"><a href="#login">登入</a>可儲存學習進度。</p>') +
      '</section><section class="panel shorts"><h2>複習短片</h2><div id="shorts"></div></section></div></div>';
    function drawList() {
      const list = document.querySelector("#lessonList");
      list.innerHTML =
        d.videos
          .map(
            (v, i) =>
              '<button data-i="' +
              i +
              '" class="' +
              (same(state.video?.id, v.id) ? "active" : "") +
              '">' +
              ic("play") +
              "<span>" +
              e(v.title) +
              "</span>" +
              (d.progress.some((x) => same(x, v.id)) ? ic("check") : "") +
              "</button>",
          )
          .join("") || '<p class="hint">目前沒有課程影片。</p>';
      list
        .querySelectorAll("button")
        .forEach(
          (b) => (b.onclick = () => choose(d.videos[Number(b.dataset.i)])),
        );
      const t = document.querySelector("#progressText");
      if (t) {
        const count = d.videos.filter((v) =>
          d.progress.some((x) => same(x, v.id)),
        ).length;
        t.textContent = "已完成 " + count + " / " + d.videos.length + " 部";
        document.querySelector("#progressBar").style.width =
          (count / Math.max(1, d.videos.length)) * 100 + "%";
      }
    }
    function choose(v, start = 0, autoplay = false) {
      state.video = v;
      const area = document.querySelector("#player"),
        complete = document.querySelector("#complete");
      document.querySelector("#vidtitle").textContent =
        v?.title || "尚未加入影片";
      complete.hidden = !v || !registration;
      if (!v) {
        area.innerHTML = "";
        drawList();
        return;
      }
      area.innerHTML = player(v.url, start, autoplay);
      const native = area.querySelector("video");
      if (native) {
        native.addEventListener(
          "loadedmetadata",
          () => {
            native.currentTime = Math.min(
              start,
              Number.isFinite(native.duration) ? native.duration : start,
            );
            if (autoplay) native.play().catch(() => {});
          },
          { once: true },
        );
        native.onended = () => {
          if (registration && !d.progress.some((x) => same(x, v.id))) mark(v);
        };
      }
      updateComplete(v);
      drawList();
    }
    function updateComplete(v) {
      const done = d.progress.some((x) => same(x, v.id));
      const btn = document.querySelector("#complete");
      btn.innerHTML = ic("check") + (done ? "已看完" : "標記已看完");
      btn.disabled = done;
      btn.onclick = () => mark(v);
    }
    async function mark(v) {
      const btn = document.querySelector("#complete");
      btn.disabled = true;
      try {
        await api("/api/progress", { video_id: v.id });
        if (state.data !== d || !root.isConnected) return;
        if (!d.progress.some((x) => same(x, v.id))) d.progress.push(v.id);
        drawList();
        updateComplete(state.video);
      } catch (err) {
        if (!root.isConnected) return;
        tell(document.querySelector("#progressAlert"), err.message, true);
        updateComplete(state.video);
      }
    }
    function drawChat() {
      const chat = root.querySelector("#chat");
      chat.innerHTML = state.exchanges
        .map(
          (x, i) =>
            '<article class="exchange"><h3>' +
            e(x.question) +
            "</h3><p>" +
            e(x.answer) +
            '</p><div class="refs">' +
            (Array.isArray(x.sources) ? x.sources : [])
              .map(
                (s, j) =>
                  '<button type="button" class="ref" data-i="' +
                  i +
                  '" data-j="' +
                  j +
                  '">' +
                  ic("clock") +
                  " <strong>" +
                  time(s.start) +
                  "–" +
                  time(s.end) +
                  "</strong>　" +
                  e(s.title || "參考片段") +
                  "</button>",
              )
              .join("") +
            "</div></article>",
        )
        .join("");
      chat.querySelectorAll(".ref").forEach(
        (b) =>
          (b.onclick = () => {
            const s =
                state.exchanges[Number(b.dataset.i)].sources[
                  Number(b.dataset.j)
                ],
              v = d.videos.find((x) => same(x.id, s.video_id));
            if (!v) {
              tell(
                root.querySelector("#askStatus"),
                "這段引用的來源影片已下架。",
                true,
              );
              return;
            }
            choose(v, Math.max(0, Number(s.start) || 0), true);
            root
              .querySelector("#player")
              .scrollIntoView({ behavior: "smooth", block: "center" });
          }),
      );
    }
    const initial =
      destination && same(destination.course, course.id) ? destination : null;
    choose(
      d.videos.find((v) => initial && same(v.id, initial.video)) || d.videos[0],
      initial?.time || 0,
    );
    if (initial) destination = null;
    drawChat();
    root.querySelector("#shorts").innerHTML = d.shorts.length
      ? d.shorts
          .map(
            (v) =>
              "<article><h3>" +
              e(v.title) +
              "</h3>" +
              player(v.url) +
              "</article>",
          )
          .join("")
      : '<p class="hint">教師發布的複習短片會顯示在這裡。</p>';
    const form = root.querySelector("#ask");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const q = form.question.value.trim();
      if (!q || form.querySelector("button").disabled) return;
      form.querySelector("button").disabled = true;
      const status = root.querySelector("#askStatus");
      tell(status, "正在查找課程片段…");
      try {
        const res = await api("/api/ask", {
          course_id: course.id,
          question: q,
        });
        if (state.data !== d || !root.isConnected) return;
        const item = {
          question: q,
          answer: res.answer,
          sources: res.sources || [],
        };
        state.exchanges.push(item);
        if (!registration)
          state.sessionHistory.push({ ...item, course_id: course.id });
        form.reset();
        drawChat();
        status.hidden = true;
        root
          .querySelector("#chat article:last-child")
          ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } catch (err) {
        tell(status, err.message, true);
      } finally {
        form.querySelector("button").disabled = false;
      }
    };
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
      shorts: d.shorts || [],
    };
    state.exchanges = [
      ...(d.history || []),
      ...(!state.user
        ? state.sessionHistory.filter((x) => same(x.course_id, id))
        : []),
    ];
    coursePage(root);
  }
  function auth(root, page) {
    const setup = page === "setup",
      reg = page === "register",
      newUser = reg || setup,
      title = setup ? "建立管理員帳號" : reg ? "註冊學生帳號" : "登入回課";
    root.innerHTML =
      '<section class="auth panel">' +
      heading(
        title,
        setup
          ? "輸入部署者提供的初始化憑證。"
          : reg
            ? "完成註冊後，即可由教師加入修課名單。"
            : "登入後可接續課程進度與提問紀錄。",
      ) +
      '<form id="authform">' +
      (setup
        ? '<label>初始化憑證<input class="field" type="password" name="token" required autocomplete="off"></label>'
        : "") +
      (newUser
        ? '<label>姓名<input class="field" name="name" maxlength="80" autocomplete="name" required></label>'
        : "") +
      '<label>電子郵件<input class="field" type="email" name="email" autocomplete="email" required></label><label>密碼<input class="field" name="password" type="password" ' +
      (newUser
        ? 'minlength="8" placeholder="至少 8 個字元" autocomplete="new-password"'
        : 'autocomplete="current-password"') +
      ' required></label><button class="btn">' +
      (setup ? "建立管理員" : reg ? "建立帳號" : "登入") +
      '</button></form><div role="status" id="authStatus" hidden></div><p class="hint">' +
      (newUser
        ? '<a href="#login">返回登入</a>'
        : '第一次使用？ <a href="#register">註冊學生帳號</a>') +
      "</p></section>";
    const form = root.querySelector("form");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const b = form.querySelector("button");
      b.disabled = true;
      try {
        const input = Object.fromEntries(new FormData(form));
        await api(
          "/api/" + (setup ? "bootstrap" : reg ? "register" : "login"),
          input,
        );
        if (!root.isConnected) return;
        const me = await api("/api/me");
        state.user = me.user;
        state.lineEnabled = me.lineEnabled;
        location.hash = state.user
          ? openDestination() || (isStaff() ? "manage" : "home")
          : "login";
      } catch (err) {
        tell(root.querySelector("#authStatus"), err.message, true);
      } finally {
        b.disabled = false;
      }
    };
  }
  function line(root) {
    root.innerHTML =
      heading("LINE 課程助教") +
      '<section class="panel"><h2>連結你的 LINE 帳號</h2><p>在 LINE 選擇修習的課程，直接從聊天室提問並開啟影片片段。</p>' +
      (!state.user
        ? '<a class="btn" href="#login">登入以綁定</a>'
        : !state.lineEnabled
          ? '<p class="notice">本網站尚未啟用 LINE 串接，目前可以在課程頁面提問。</p>'
          : '<button id="bind" class="btn">取得綁定碼</button><div id="binding" role="status"></div>') +
      "</section>";
    const b = root.querySelector("#bind");
    if (b)
      b.onclick = async () => {
        b.disabled = true;
        try {
          const d = await api("/api/line-bind", {}),
            dest = safeUrl(d.botUrl);
          root.querySelector("#binding").innerHTML =
            "<p>將一次性綁定碼傳給 LINE 助教。</p><p><strong>" +
            e(d.code) +
            "</strong></p>" +
            (dest
              ? '<a class="btn secondary" href="' +
                e(dest) +
                '" target="_blank" rel="noopener noreferrer">開啟 LINE</a>'
              : "");
        } catch (err) {
          tell(root.querySelector("#binding"), err.message, true);
        } finally {
          b.disabled = false;
        }
      };
  }
  async function feedback(root, token) {
    root.innerHTML =
      heading("公告與問題回報") +
      '<section class="panel"><h2>系統公告</h2><div id="announcements"></div></section><section class="panel"><h2>回報問題</h2>' +
      (state.user
        ? '<form class="formstack"><label>遇到什麼問題？<textarea class="field" name="description" rows="4" required maxlength="1500"></textarea></label><button class="btn">送出回報</button></form><p id="reportStatus" role="status" hidden></p>'
        : '<p><a href="#login">登入</a>後可回報問題。</p>') +
      "</section>";
    const list = root.querySelector("#announcements");
    if (!state.user) list.textContent = "登入後可查看系統公告。";
    else {
      try {
        const r = await api("/api/manage/announcements");
        if (token !== generation) return;
        const arr = Array.isArray(r) ? r : r.announcements || [];
        list.innerHTML = arr.length
          ? arr
              .map(
                (x) =>
                  "<article><h3>" +
                  e(x.title) +
                  '</h3><p class="plain">' +
                  e(x.body) +
                  "</p></article>",
              )
              .join("")
          : '<p class="hint">目前沒有公告。</p>';
      } catch (err) {
        tell(list, err.message, true);
      }
    }
    const f = root.querySelector("form");
    if (f)
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const b = f.querySelector("button");
        b.disabled = true;
        try {
          await api("/api/manage/report", {
            description: f.description.value.trim(),
          });
          f.reset();
          tell(root.querySelector("#reportStatus"), "已送出問題回報。");
        } catch (err) {
          tell(root.querySelector("#reportStatus"), err.message, true);
        } finally {
          b.disabled = false;
        }
      };
  }
  async function render() {
    const token = ++generation;
    const { page, id } = route();
    const titles = {
      home: "我的教室",
      course: "課程教室",
      manage: "教學管理",
      line: "LINE 助教",
      login: "登入",
      register: "註冊",
      setup: "初始化",
      feedback: "公告與回報",
      profile: "我的帳號",
    };
    document.title = (titles[page] || "我的教室") + "｜回課 EchoClass";
    const root = shell(page, titles[page] || "我的教室");
    root.innerHTML = '<p role="status">載入中…</p>';
    window.scrollTo(0, 0);
    try {
      if (["login", "register", "setup"].includes(page)) auth(root, page);
      else if (page === "course") await course(root, id || "demo", token);
      else if (page === "line") line(root);
      else if (page === "feedback") await feedback(root, token);
      else if (page === "manage" && isStaff()) {
        root.innerHTML =
          heading(state.user.role === "admin" ? "系統管理" : "教學管理") +
          '<div id="manage"></div>';
        if (typeof window.renderManage !== "function")
          throw Error("教學管理介面未載入");
        await window.renderManage(root.querySelector("#manage"), state.user);
      } else if (page === "profile" && state.user) {
        root.innerHTML =
          heading("我的帳號") +
          '<div class="panel"><h2>' +
          e(state.user.name) +
          "</h2><p>" +
          e(state.user.email) +
          "</p><p>" +
          e(
            { student: "學生", teacher: "教師", admin: "管理員" }[
              state.user.role
            ] || state.user.role,
          ) +
          "</p></div>";
      } else await home(root, token);
    } catch (err) {
      if (token !== generation) return;
      root.innerHTML =
        '<div class="panel"><h2>無法載入這個頁面</h2><p class="error">' +
        e(err.message) +
        '</p><button type="button" class="btn">重試</button> <a class="btn secondary" href="#home">回到教室</a></div>';
      root.querySelector("button").onclick = render;
    }
  }
  addEventListener("hashchange", render);
  async function init() {
    try {
      const m = await api("/api/me");
      state.user = m.user;
      state.lineEnabled = !!m.lineEnabled;
    } catch {}
    if (destination && !location.hash) {
      const page = openDestination() || "login";
      history.replaceState(
        null,
        "",
        location.pathname + location.search + "#" + page,
      );
    }
    await render();
  }
  init();
})();
