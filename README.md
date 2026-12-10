# 回課 EchoClass

在課程影片旁提問，從答案直接跳回講解片段。公開首頁附一門原創的資料庫示範課，訪客可直接試用。正式課程、上傳影片與短片由伺服器依角色及修課名單授權。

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
- 教師可在支援的瀏覽器下載 Whisper 模型，在裝置上轉錄短片。也可執行 `python -m pip install faster-whisper` 後用 `python transcribe.py --help` 查看本機轉錄方式。
- 設定伺服器環境變數 `GEMINI_API_KEY` 後，登入者可使用生成式回答，教師也可對已上傳的小型檔案使用伺服器轉錄。用量與費用由金鑰供應商及帳戶方案決定。
- LINE 選用環境變數 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_BOT_URL`。LINE Messaging API Webhook 設為本站的 `/api/line-webhook`；使用者須登入並綁定。

## 部署與交付

來源是可直接執行的 Node.js 及 SQLite 系統，同一份程式也能建置為 Sites 的 Cloudflare Worker，D1 儲存課程與會員資料，R2 儲存影片。部署檔由 `npm run build` 生成於 `dist`。部署網址改變時，建置前設定 `SITE_ORIGIN` 重新產生 QR Code。金鑰、管理員設定碼、本機資料庫及使用者上傳內容均不應提交到 GitHub。

公開展示網址：https://echoclass-study-1217.qiu1013.chatgpt.site


## 帳號與密碼重設

- 展示學生由一般登入入口使用 `student / 1234`，展示管理員由 `/admin` 使用 `admin / 1234`。展示帳號可看公開課程和示範後台，無權讀寫正式資料。可管理正式課程的管理員仍由一次性設定碼建立。
- 正式帳號於「我的帳號」修改個人資料、密碼和頭像。變更 Email 或密碼須輸入目前密碼。
- 正式寄送密碼重設信需在伺服器設定 `RESEND_API_KEY` 與 `RESET_MAIL_FROM`。寄件地址須符合 Resend 的寄件網域驗證要求。未設定時，忘記密碼頁會指示使用者聯絡管理員。

課程與修課操作的延伸功能記錄於 [FEATURES.md](FEATURES.md)。
