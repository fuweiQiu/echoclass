# 回課 EchoClass

在課程影片旁提問，從答案直接跳回講解片段。公開首頁附四門原創示範課，訪客可直接試用。正式課程、上傳影片與短片由伺服器依角色及修課名單授權。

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
- 教師可在支援的瀏覽器下載 Whisper 模型，在裝置上轉錄短片。也可執行 `python -m pip install -r requirements-transcription.txt` 後用 `python transcribe.py --help` 查看本機轉錄方式。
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

## 影片批次與背景轉錄

教師在「教材」中可一起加入本機影片與 YouTube 連結。每批最多 10 支，單支最多 500 MB。批次與分段進度保存在伺服器；上傳中斷後重新選擇原檔即可續傳。相同的 YouTube 影片識別碼在同一課程只能新增一次。學生只能看到已完成字幕索引的批次教材。

預設在教師的瀏覽器下載 Whisper 模型並執行轉錄，使用支援 WebCodecs 的新版 Chrome 或 Edge。瀏覽器可在站內切換頁面；需要關閉分頁或處理長影片時，可以在自己的電腦啟動下方執行器，或匯入 SRT／VTT。播放建議使用 H.264/AAC 的 MP4，其他容器的播放與解碼視瀏覽器支援而定。

```sh
python -m pip install -r requirements-transcription.txt
python video_runner.py https://echoclass-study-1217.qiu1013.chatgpt.site --email teacher@example.com
```

背景執行器需要保持運作，預設會索取教師登入密碼並只取能管理的課程。可取消教師頁面的「使用此瀏覽器自動處理」選項，讓執行器接手。也可加上 `--once` 只處理目前排隊中的影片。

如需從有權管理的 YouTube 影片讀取字幕，或將上傳的影片同步到組織頻道，請在伺服器設定 `YOUTUBE_CLIENT_ID`、`YOUTUBE_CLIENT_SECRET` 與 `YOUTUBE_REFRESH_TOKEN`，授權時使用 YouTube 可讀取字幕且可上傳的權限（例如 `youtube.force-ssl`）。第三方影片的字幕仍需權限，無法下載時可匯入字幕。Google 可能限制未審核 OAuth 專案上傳的影片為私人，系統收到此結果會保留站內影片並顯示同步失敗。

## 教材掛載、觀看與對話

教師可在「教材」掛載其他可管理課程中已就緒的影片。解除掛載只影響目前課程；永久刪除原片會撤下所有掛載、清除索引與相關課程快取，並嘗試將由本站同步的 YouTube 影片設為私人。

登入的學生實際播放覆蓋 80% 就會標記完成，並保存上次播放位置。直接播放的檔案使用瀏覽器影音事件，YouTube 使用官方 IFrame Player API。

網頁對話按課程和個人保存。每則問題最多 50 字。Web 和 LINE 共用提問額度，預設每日 5 次、每人每月 150 次、全站每月 3000 次（依台灣時間重置）。管理員可設定 `DAILY_QUESTION_LIMIT`、`MONTHLY_USER_QUESTION_LIMIT` 與 `MONTHLY_SITE_QUESTION_LIMIT` 調整。


## 教材證據與常見問答

回答狀態區分已回答、教材沒有索引、找不到足夠證據和暫時服務失敗。回答附可核對的逐字稿與時間碼。當 Gemini 已設定，模型會選出真正採用的逐字原句，系統驗證片段編號及引文；外部服務失敗時可重試。

課程 FAQ 只在新對話的第一個問題生效。完全相同經正規化的答案可在月額度耗盡時使用，仍會計入每日額度。高度相似由課程內的問題用語、意圖和條件判斷。有 Gemini 金鑰時，可用 `GEMINI_EMBEDDING_MODEL` 調整語意比對模型。可設定 `MONTHLY_USER_AI_TOKEN_LIMIT` 與 `MONTHLY_SITE_AI_TOKEN_LIMIT` 控制 Gemini 回答的月用量。

公開示範課目前包含資料庫、統計、Python 及媒體素養，皆附原創華語短講與帶時間碼的逐字稿。
