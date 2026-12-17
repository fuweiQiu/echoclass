# 回課 EchoClass

在課程影片旁提問，從答案直接跳回講解片段。首頁可瀏覽課程列表，登入後可進入開放選修課程。採修課名單授權的課程依角色與資格開放。

## 線上課程

開啟[回課 EchoClass](https://echoclass-study-1217.qiu1013.chatgpt.site/)瀏覽課程簡介，登入後可繼續進入原本選擇的教室。

- [Python 入門](https://echoclass-study-1217.qiu1013.chatgpt.site/#course/demo-python)可以展示分章節的教室、可點選的分支學習地圖，以及三支附繁體字幕的入門影片。
- [資料庫入門](https://echoclass-study-1217.qiu1013.chatgpt.site/#course/demo)可以示範提問「主鍵和外鍵有什麼差別？」並點擊答案中的時間碼回到影片。
- [統計入門](https://echoclass-study-1217.qiu1013.chatgpt.site/#course/demo-statistics)與[媒體素養](https://echoclass-study-1217.qiu1013.chatgpt.site/#course/demo-media)也可直接看影片和提問。

[FEATURES.md](FEATURES.md) 記錄各項功能與操作流程。

## Android App

在正式站的「我的教室」按「下載 Android App」，或從 [GitHub Releases 下載 APK](https://github.com/fuweiQiu/echoclass/releases/download/android-v1.0.0/EchoClass-Android.apk)。適用於 Android 8.0 以上，以 WebView 開啟正式站，需連網使用。

Windows 開發環境使用 JDK 17 以上、Android SDK Platform 35 與 Build-Tools 35.0.1。設定 `JAVA_HOME` 和 `ANDROID_HOME` 後執行 `./android/build.ps1`，APK 位於 `dist/android/`。首次建立簽章才加 `-InitializeSigning`。簽章檔與 Windows 帳號保護的密碼儲存在 `%LOCALAPPDATA%\EchoClass\AndroidSigning`。發布更新時需保留同一把簽章金鑰並提高 `AndroidManifest.xml` 的 `versionCode`。

## 專案結構

- [src/](src) 放網站前端、伺服器程式與共用模組。
- [demo/](demo) 放公開示範影片、逐字稿和展示 QR Code。
- [scripts/](scripts) 放建置、本機啟動及影片轉錄工具。
- [drizzle/](drizzle) 放資料庫遷移，[tests/](tests) 放整合測試。

## 啟動

使用 Node.js 24。

```sh
npm ci
npm run build
npm start
```

本機網址為 http://localhost:4177。首次執行 build 會在忽略追蹤的 `.local/admin-setup-code.txt` 產生一次性管理員設定碼。用同一個建置發布後，在網站網址加 `/#setup` 建立首位管理員。正式管理員往後從 `/admin` 登入。先由教師註冊一般帳號，再用管理員後台設定教師權限。教師可發布課程、匯入已註冊學生的 Email、上傳影片及匯入 SRT/VTT。使用 (SRT) 或 (VTT) 時保留每一段的起訖時間。

## 語音與問答

- 預設依字幕檢索並引用片段，不需外部 AI 金鑰。找不到足夠資料時會提示改問。
- 教師可在支援的瀏覽器下載 Whisper 模型，在裝置上轉錄短片。也可執行 `python -m pip install -r scripts/requirements-transcription.txt` 後用 `python scripts/transcribe.py --help` 查看本機轉錄方式。
- 設定伺服器環境變數 `GEMINI_API_KEY` 後，登入者可使用生成式回答，教師也可對已上傳的小型檔案使用伺服器轉錄。用量與費用由金鑰供應商及帳戶方案決定。
- LINE 需要 `LINE_CHANNEL_SECRET` 與 `LINE_CHANNEL_ACCESS_TOKEN`。可加上 `LINE_BOT_ID`（官方帳號的 `@...`）及 `LINE_BOT_URL`（官方加好友頁）。省略 ID 時會使用 LINE 的機器人資訊端點取得。部署後，在 LINE Developers 將 Messaging API Webhook 設為本站的 `/api/line-webhook`，驗證並開啟 Webhook。由正式學生登入取得綁定碼或由正式課程掃描 QR Code。

## 部署與交付

來源是可直接執行的 Node.js 及 SQLite 系統，同一份程式也能建置為 Sites 的 Cloudflare Worker，D1 儲存課程與會員資料，R2 儲存影片。部署檔由 `npm run build` 生成於 `dist`。部署網址改變時，建置前設定 `SITE_ORIGIN` 重新產生 QR Code。金鑰、管理員設定碼、本機資料庫及使用者上傳內容均不應提交到 GitHub。

## 帳號與密碼重設

- 使用電子郵件帳號登入。學生可從註冊頁建立帳號，教師權限由管理員配置。管理員使用 `/admin` 登入。密碼短於 8 字元的既有帳號，下一次成功登入時須先變更密碼。
- 正式帳號於「我的帳號」修改個人資料、密碼和頭像。變更 Email 或密碼須輸入目前密碼。
- 正式寄送密碼重設信需在伺服器設定 `RESEND_API_KEY` 與 `RESET_MAIL_FROM`。寄件地址須符合 Resend 的寄件網域驗證要求。未設定時，忘記密碼頁會指示使用者聯絡管理員。

課程與修課操作的延伸功能記錄於 [FEATURES.md](FEATURES.md)。

## 隱私與無障礙營運

- 頁尾連到隱私權政策、使用條款、無障礙聲明和免登入申請表。以 `PRIVACY_OPERATOR_NAME` 設定實際蒐集個資的組織或經營者全名，頁面預設顯示專案團隊名稱。正式營運者應核對適用法規、第三方帳戶與資料保存安排。
- 管理員從「系統總覽 → 處理隱私與無障礙申請」查看案件。處理人員定期查收，利用既有且可信的資料確認身分，依申請類型處理並直接回覆聯絡人，再更新狀態。申請表只收類別、電子郵件與文字，管理介面於載入時清理結案滿一年的申請。教師在將既有自行註冊的帳號加入限制修課課程前，應核對學生身分。
- 對於個資事件，先限制存取與保全必要紀錄，由經營者確認影響範圍、必要通知及補救。公開分享前也要確認教材授權，先前已公開上傳至 GitHub 的素材依該存放庫的分享狀態管理。

## 影片批次與背景轉錄

教師在「教材」中可一起加入本機影片與 YouTube 連結。每批最多 10 支，單支最多 500 MB。批次與分段進度保存在伺服器；上傳中斷後重新選擇原檔即可續傳。相同的 YouTube 影片識別碼在同一課程只能新增一次。學生只能看到已完成字幕索引的批次教材。

正式站的 GitHub Actions 執行器每十分鐘排程檢查已上傳的影片，教師可以在上傳完成後關閉分頁。可從管理員總覽查看執行器心跳。執行器使用 Sites 與 GitHub Actions Secrets 同名的 `VIDEO_RUNNER_SECRET`，只授權轉錄佇列及有租約的影音讀取。課程檔案只在執行期間暫存，不寫入 GitHub 存放庫或工作紀錄。

本機開發可在支援 WebCodecs 的 Chrome 或 Edge 啟用瀏覽器轉錄，或使用下方獨立執行器及 SRT／VTT 匯入。播放建議使用 H.264/AAC 的 MP4，其他容器的播放與解碼視瀏覽器支援而定。

```sh
python -m pip install -r scripts/requirements-transcription.txt
python scripts/video_runner.py https://echoclass-study-1217.qiu1013.chatgpt.site --email teacher@example.com
```

背景執行器需要保持運作，預設會索取教師登入密碼並只取能管理的課程。可取消教師頁面的「使用此瀏覽器自動處理」選項，讓執行器接手。也可加上 `--once` 只處理目前排隊中的影片。

如需從有權管理的 YouTube 影片讀取字幕，或將上傳的影片同步到組織頻道，先在 Google Cloud 啟用 YouTube Data API v3，使用目標頻道授權具備可上傳、讀取字幕及更新影片的範圍（例如 `youtube.force-ssl`）。將 OAuth 應用程式的 `YOUTUBE_CLIENT_ID`、`YOUTUBE_CLIENT_SECRET` 和離線授權取得的 `YOUTUBE_REFRESH_TOKEN` 設定到 Sites，重新部署後驗證不公開上傳與嵌入播放。第三方影片的字幕仍需權限，無法下載時可匯入字幕。

## 教材掛載、觀看與對話

教師可在「教材」掛載其他可管理課程中已就緒的影片。解除掛載只影響目前課程；永久刪除原片會撤下所有掛載、清除索引與相關課程快取，並嘗試將由本站同步的 YouTube 影片設為私人。

登入的學生實際播放覆蓋 80% 就會標記完成，並保存上次播放位置。直接播放的檔案使用瀏覽器影音事件，YouTube 使用官方 IFrame Player API。

網頁對話按課程和個人保存。每則問題最多 50 字。Web 和 LINE 共用提問額度，預設每日 5 次、每人每月 150 次、全站每月 3000 次（依台灣時間重置）。管理員可設定 `DAILY_QUESTION_LIMIT`、`MONTHLY_USER_QUESTION_LIMIT` 與 `MONTHLY_SITE_QUESTION_LIMIT` 調整。


## 教材證據與常見問答

登入者在伺服器設定 `GEMINI_API_KEY` 後可使用語意向量檢索與生成式回答。問答會比對本課程已完成的逐字稿向量，也納入關鍵字命中的片段。Gemini 將內容整理成答案，系統核對每段引文是否存在於原文，再檢查引用能否支持結論。時間碼取自教材，點擊引文可跳到對應影片位置。

背景處理器會替既有教材和新增或更新的字幕建立索引，提問時也會補建該課程的一批向量。若找不到足夠教材，系統會拒答。索引尚在建立或服務暫時失敗時，介面會提示重試。未設定金鑰時，問答會摘錄教材原文。

課程 FAQ 只在新對話的第一個問題生效。完全相同經正規化的答案可在月額度耗盡時使用，仍會計入每日額度。高度相似由課程內的問題用語、意圖和條件判斷。預設生成模型為 `gemini-3.5-flash-lite`，向量模型為 `gemini-embedding-001`。可設定 `GEMINI_MODEL` 與 `GEMINI_EMBEDDING_MODEL` 更換相容模型，或用 `MONTHLY_USER_AI_TOKEN_LIMIT` 與 `MONTHLY_SITE_AI_TOKEN_LIMIT` 控制 Gemini 回答的月用量。

開放選修課程目前包含資料庫、統計、Python 及媒體素養，皆附原創華語短講與帶時間碼的逐字稿。

## 教學短片與問題回報

- 教師可在「教學管理」的「教學短片」選題。先凍結逐字稿，再用證據生成分鏡、口白及字幕。可保留舊版、依回饋生成新版、核准或放棄。沒有 Gemini 金鑰時，從凍結的原文生成腳本。可設 `SHORTS_ENABLED=false` 關閉腳本工作台。
- 核准腳本後可上傳外部剪輯完成的短片（最多 500 MiB），確認 AI 揭露與分身使用同意。短片可先上傳到站內、預覽及審核。YouTube 頻道要使用本 README 所列 OAuth 變數，並允許不公開上傳與嵌入播放。若 OAuth 專案仍限制影片為私人，需由頻道管理者處理。成品完成 YouTube 處理且核准後，才出現在學生短片牆。若關閉處理頁，可重新開啟工作台接續同步。
- 學生與教師可回報類別、影響程度和說明，並附最多三張 JPEG、PNG 或 WebP，每張最多 10 MiB。截圖存在 R2，只有回報人及正式管理員可讀取。管理員可篩選、更新四種處理狀態及備註，學生端可查自己的處理進度。
