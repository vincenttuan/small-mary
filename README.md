# 小瑪莉 BAR 台 - v1.3.0

繁體中文、手機與 PC 可玩的復古 24 格跑燈遊戲，採用使用者提供的原始素材。

- 遊戲：https://vincenttuan.github.io/small-mary/player.html
- 分享至 LINE 直接使用一般遊戲網址即可，不需要手動加參數。
- Firebase 專案：small-mary-vincenttuan；Google Authentication + 新加坡 Realtime Database。
- 僅提供娛樂用虛擬積分，僅作為遊戲紀錄。

## 帳號與餘額

重新開放補發活動 `reopening-20261216`：管理員在維護期間為當時已建立的帳號各補發 200 點，包含 0 點帳號；新增帳號維持首次 500 點，不補領此活動。`grantReopening200` 僅可從 Apps Script 編輯器執行，使用與遊戲相同的全域鎖，以單次原子 PATCH 同時更新玩家 Credits、revision、本人補發收據、排行榜、稽核及私有活動名單。重跑同一活動不再加點；Bonus、押注及歷史保留。

玩家登入後讀取本人後端補發收據，在遊戲動畫完成後顯示「＋200」及補發前後 Credits。通知只播放視覺效果，不執行發點；同一裝置以帳號與活動編號記住已顯示狀態。換裝置或清除本機資料可能再次看到通知，後端不會再次發點。瀏覽器允許音效／震動時提供得分回饋；減少動態效果設定直接顯示結果。

每日打卡：登入後按「每日打卡 ＋150」，每個 UID 每天限領一次，台灣時間 00:00 換日，新帳號當天也可領取，不補領漏掉的日期。須先完成本局或清除押注。後端只接受 `checkIn` 與空參數，由伺服器時鐘決定日期、固定加 150 點；日期、金額、UID 不可由玩家傳入。與遊戲共用 ScriptLock、revision、操作 ID、Google 身分驗證、配額與原子更新，餘額／排行／稽核／每日收據同時寫入。即使舊操作收據超過 32 筆被淘汰，獨立 `dailyCheckIn` 紀錄仍阻止同一天重領。

通知收起：一般重新開放公告可手動關閉，前景顯示 8 秒後自動收起；同一裝置已讀公告或已看過補發通知者不再顯示。補發與打卡成功視窗播放 1.2 秒數字增加動畫、6 秒後自動關閉，也可立即關閉。維護、離線及存檔異常訊息不受自動關閉機制影響。這些顯示紀錄只存在本機，完全不影響後端領點資格。

安全升級：舊版前端計分已停用。現在採用 Firebase Spark + 免費 Google Apps Script 後端，部署步驟見 [apps-script/DEPLOY.md](apps-script/DEPLOY.md)。未完成後端部署及驗證前，serviceStatus/gameEnabled 維持 false，不能恢復客戶端寫入規則。

必須使用 Google 帳號登入。每個帳號首次建立雲端存檔時獲得 500 分，只發放一次。之後登入、重新整理、換裝置或清除瀏覽器資料都讀取同一 UID 的餘額。用完不補分，不提供小豬倒數或重設按鈕。舊版未登入的本機分數不匯入帳號。

既有安全版存檔在重新整理時直接透過 Firebase 已驗證的唯讀權限載入，不額外呼叫 Apps Script。只有新帳號、舊存檔升級與符合條件的開發者補分才執行後端初始化。Spin 的扣款、抽選與得分在同一個後端操作完成；動畫期間隱藏獎分及新歷史，Run 結束就揭曉已確認結果，不再追加結算請求。免費再轉仍由後端決定，保留局號與冷卻檢查。

開發者例外：只有已驗證的 Google 帳號 vincenttuan@gmail.com，在 credits 為 0、reservedBet／bonus／bets 全為 0 且沒有 pending 時，由後端補至 500。保留原有局數、紀錄及首次發放資料。身分由 Google 驗證的 Firebase ID token 決定，不能從前端傳入 email 或開發者身分。

## 贈送分數

Credits 下方「贈送分數」→ 搜尋玩家名稱／玩家編號 → 選擇 50 分倍數 → 核對收件者、分數與剩餘 Credits → 確認贈送。提供 ±50、50／100／200 與「全部可送」，不足 50 的尾數保留。雙方須先以 Google 登入建立安全存檔；收件者不必在線。送出前須完成本局、收分或清除押注。依管理者測試需求，開發者 vincenttuan@gmail.com 也可送出；保留原有歸零補 500 規則。贈送本身只執行扣分與入帳，補分仍由後續符合條件的可信任遊戲操作／重新登入執行並記錄 refill 稽核。一般玩家不補分。

搜尋由已驗證的後端執行，不限排行榜前 100 名，每頁 20 人。僅回傳公開名稱、Google 頭像與 UID，不回傳 Email、餘額或私人遊戲資料。公開目錄快取 60 秒；輸入停止 800ms 後搜尋，後端對每個帳號限制連續搜尋間隔。

`planGift` 與所有遊戲寫入共用 ScriptLock，後端驗證身分、正整數 50 倍數、對方帳號、本人 revision、遊戲狀態與足夠分數；禁止自己送自己。單次根節點原子 PATCH 同時更新雙方存檔、雙方排行榜、雙方稽核與永久轉帳紀錄，共 7 個路徑。任何一筆不能只扣不加。`giftTransfers/{senderUid}/{requestId}` 永久保存指令指紋，操作收據淘汰後仍防止同一請求再次轉帳。所有客戶端寫入仍被規則拒絕。

收到贈分只改變 Credits、revision、收據與 incoming gift 計數；保留對方局號、押注、Bonus、冷卻與原操作收據。進行中的 Spin／比大小仍能以符合指紋的後端收據快速確認；額外 revision 必須完全由 incoming gift 計數解釋，不能把其他分頁的新操作誤認為原局。收分通知在安全閒置時顯示、6 秒自動關閉；雙方可查看最近 20 筆紀錄。通知與動畫不發點。完整稽核與轉帳紀錄僅後端可讀。

仍採免費方案；gift 配額成本為一般操作的 3 倍，保留既有免費額度保護。Google UID 只證明帳號身分，不能證明一人僅有一個帳號；既有每帳號首次 500 與每日 150 規則保持不變。

驗證：177 項單元／整合測試、Firebase 規則模擬器、GAS 真實執行環境的隔離原子寫入與重試測試、14 項不改分 HTTP 探測均通過；390px／320px 介面以合成玩家測試。`tests/gift-preview.html` 只提供隔離 UI 預覽，不連接帳號或後端。未使用真人帳號執行轉帳。

## 前 100 名排行榜

頂部「排行榜」顯示目前 Credits 最高的 100 名玩家；不足 100 人列出全部現有玩家，包含 0 分。Bonus 尚未收分時不計入 Credits。同分並列同一名次，後續名次跳過已占位的人數（例如 1、2、2、4）；並列玩家之間以帳號鍵固定排序，登入帳號在榜上標示「你」。Google 有提供頭像時顯示；缺少國別時留白，全部缺少時隱藏國別欄，不以語言、姓名或 IP 推測。

後端將餘額、leaderboard/{uid} 與稽核事件以同一個原子更新寫入，前端不能自行上傳或保留舊排名。排行榜查詢使用 orderByChild('credits') 與 limitToLast(100)，僅 Google 登入者能讀取。Email、押注、開獎歷史不公開。國別不提供手動選單，無資料就使用空字串。

遊戲操作只送出意圖與操作 ID。後端使用全域寫入鎖、遞增 revision、操作 ID 去重與 5.852 秒冷卻時間，負責扣款、抽選與計分。水果選取、清除、重押為即時本機預覽，按 Spin 才一次提交整組次數；按鍵音效、跑燈、猜大小與收分動畫立即啟動，與後端確認並行。Run 結束並取得後端確認後立即開放下一個按鍵；剩餘冷卻在下一次操作的動畫期間等待，時間依 Firebase 存檔的 lockedUntil 及伺服器時差估計，後端仍以自己的時鐘強制驗證。網路失敗重試沿用相同操作 ID，不重複扣款或收分。離線與配額耗盡時停止計分，不退回前端自行計算。

操作確認可以來自 HTTP 回覆，或目前登入者 Firebase 存檔中的後端收據；必須符合相同 requestId、指令內容、預期 revision 與收據版本，普通餘額更新不能代替操作確認。Firebase 規則禁止所有客戶端寫入收據與分數。已提交的操作不必額外等待 Apps Script 回覆轉址，晚到的舊回覆不能覆蓋新操作；若兩條途徑都未確認，仍保持等待，不捏造結果。排行榜只在開啟時訂閱，關閉後停止讀取與重畫；登入先載入玩家餘額。Firebase SDK 提前載入，重複押注不再重建未變動的歷史清單。免費後端與實際網路仍可能有延遲，不保證每次回覆都早於音樂結束。

資料位於 players/{uid}，相同 Google UID 僅能讀取。玩家與開發者均不能直接寫入積分、排行榜或稽核資料；只有可信任後端有寫入權限。舊餘額保留為未經驗證的升級基準，不只憑高分判定作弊。安全檢查見 [SECURITY-AUDIT.json](SECURITY-AUDIT.json)。比大小連勝乘至 9 倍仍是原遊戲規則，因此高分本身不代表異常。

## LINE 與 Google 登入

不帶參數的 player.html 在 LINE 內會自動嘗試開啟外部 Chrome，不啟動 Google OAuth；畫面保留「用 Chrome 開啟」、「用預設瀏覽器開啟」及複製網址。Android 使用 Chrome intent，iOS 使用 Chrome URL scheme；1.5 秒後若頁面仍在前景，改用 LINE 的 openExternalBrowser=1 請求外部瀏覽器。帶此標記返回 LINE 時不再自動跳轉，避免迴圈，仍不啟動登入。外部開啟受手機與 LINE 設定影響，若阻擋自動開啟，需點按 Chrome 按鈕或 LINE 選單。已在外部瀏覽器時直接進入遊戲。

Google 登入在外部瀏覽器由點擊按鈕觸發 signInWithPopup，不使用跨網域 redirect 回到 GitHub Pages。LINE 判斷依實際 user agent，不因網址已有 openExternalBrowser=1 就誤認已離開 LINE。

參考：[LINE URL scheme](https://developers.line.biz/en/docs/line-login/using-line-url-scheme/)、[Firebase Google 登入](https://firebase.google.com/docs/auth/web/google-signin)、[redirect 限制](https://firebase.google.com/docs/auth/web/redirect-best-practices)、[Chrome Android intent](https://developer.chrome.com/docs/android/intents)。

## 玩法

每按一次圖案增加 1 次押注，畫面可用 credits 立即預扣 5 點。按 Spin 時後端依真實餘額一次扣款及開局；尚未 Spin 的新選取不寫入雲端，重新整理會取消。下方顯示次數，最多每項 99 次；大圖案維持原牌價，小圖案為原牌價減半後無條件進位到 5 的倍數，全部使用整數。中獎分數＝該圖案押注次數 × 對應大小圖案分數。小 BAR、小 77、小星星與小水果皆適用；已產生的 Bonus 保留原分數。舊版已預扣的押注在提交時合併計算，不重複扣款。未押注不能 Spin；最後 5 點已選取仍可開始。

| 圖案 | BAR | 77 | 星星 | 西瓜 | 鈴鐺 | 芒果 | 橘子 | 蘋果 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 大圖案每次分數 | 100 | 40 | 30 | 20 | 20 | 15 | 10 | 5 |
| 小圖案每次分數 | 50 | 20 | 15 | 10 | 10 | 10 | 5 | 5 |

24 格等機率，含 2 格 ONCE MORE，保留本局押注免費再轉。小蘋果共 3 格：上排第 3 格、右側西瓜下方、下排第 5 格。「清除」退回尚未開局押分；「重押上局」支付相同次數的押注。未中獎、猜錯或收分後清空本局押注。

中獎後按 Big（5–9）或 Small（0–4）猜大小，每個數字等機率。每猜對一次累計倍率由 1 升至 2、3，最高 9，乘上當下 bonus；例如 10 → 20 → 60 → 240。到 9 倍後仍可一直猜，每次乘 9；猜錯 bonus 歸零。中央只顯示倍率數字，不顯示 ×。比大小時中央 Big／Small 下方兩顆圓燈交替閃動，最後停在實際開出的那一邊。

Score 收分沿用金撲克－7PK 的跳分曲線、合成音效與預設音量。分數依 1～5 段速度轉入 Credits，小額至少 480 毫秒、大額最多約 3.2 秒。正常畫面更新時最後五分逐點收尾，掉幀超過期限則直接呈現完成值。按下時播放 440 Hz 按鍵音，動畫起始即播放 1568 Hz 短音，之後在距上次短音超過 60 毫秒的跳分時再響。動畫與後端確認均成功後，讓最後一聲自然接上每隔 60 毫秒依序播放的 784、1047、1319、1568 Hz 四音。期間停用遊戲操作。動畫預覽與雲端餘額分離，確認失敗恢復或同步真實紀錄。切到背景時停止音效與剩餘動畫，仍等待後端確認。音效開關只儲存在目前瀏覽器。

## 復古介面與聲音

使用 Background05.jpg、Number.png、LightOffOn.png、CircleOffOn.png 及原版銀色立體按鈕去背圖集；以 480 × 730 比例縮放。Big／Small／Spin／Score 保留原始 3D 外觀。

押注聲音依序為 BAR Do、77 Re、星星 Mi、西瓜 Fa、鈴鐺 So、芒果 La、橘子 Si、蘋果 uDo。Big 按鍵用 Ding4，Small 按鍵用 Ding2，Spin 用 Run，Score 使用與金撲克－5PK 相同的跳分短音與完成音。中獎後等待比大小時循環 Bingo2B；按下 Big／Small 後，比大小開獎過程改播最大音量 Run，猜中後恢復 Bingo2B 提醒繼續選擇，猜錯則停止。

比大小使用已解鎖的 Web Audio 完整播放一次 Run，燈號依音軌時鐘互閃，收到音軌 ended 事件才停在結果。實際時長依瀏覽器解碼結果，約 5.85 秒；靜音及減少動態效果設定不縮短開獎時間。音效無法播放時，才使用同時長的無聲計時。

Run.mp3 已放大 12 dB，192 kbps MP3；播放音量 100%。跑燈跟隨音軌 currentTime / duration，收到 ended 才停止。靜音或背景時保持無聲音軌時間；播放失敗才採 5.851429 秒備援時間軸。

支援 Vibration API 的手機按可用按鈕時提供 20 毫秒短震動。電腦快捷鍵：1–8 押注、空白 Spin／Score、Esc 關閉說明。

## 開發與驗證

### 開發者監控中心（v1.4.0）

`monitor.html` 只允許已驗證的 Google 開發者帳號 `vincenttuan@gmail.com` 讀取監控資料及呼叫管理 API。靜態 HTML 可公開下載，權限由 Firebase 規則與 Apps Script 重複驗證；任何瀏覽器，包括開發者，都不能直接寫入分數、稽核或管理狀態。

在線玩家優先、依最近後端活動排序；可搜尋名字／UID、篩選在線／離線／待查／已暫停。顯示 Credits、Bonus、押注、結果、同分跳號名次及轉分次數。點玩家可查看累計遊戲收分、押注支出與退款、好友送入／送出、每日領取、系統活動、開發者補分、後台發放及對帳差額。轉分明細含對象、分數、時間及前後餘額，每頁 50 筆；可信任紀錄以前的分數標示為舊基準，不宣稱能證明其來源。

後台發分每人 50～1,000 分、50 的倍數，可選一人、多選、全部在線或全部玩家。確認視窗固定當下名單並顯示總額；每批最多 500 位，已暫停帳號不列入。後端重新檢查名單，任何一位不合格就整批拒絕；通過後餘額、排名、監控摘要、玩家稽核及永久管理收據在同一 PATCH 入帳。未確認回應沿用同一 requestId，並在同分頁重新整理後保留待確認指令。後台發分不從開發者餘額扣款，來源獨立記帳。遊戲進行中收到分數不改變本局結果、Bonus 或 Run 冷卻時間。

暫停／恢復需原因與管理版本，使用與遊戲一致的版本衝突保護；停止新的押注、比大小、收分、每日領取、送出／收到贈分及後台發分，保留既有帳目與本局。不能暫停開發者。一般維護期間仍可管理帳號。

風險提示涵蓋短期大量被拒絕的請求、每分鐘 60 次操作／5 次送分、交易與存檔不一致或未對帳差額。提示附原因，僅供人工查證，不會自動停權；高分、猜中、正常重試及合法開發者補分不是作弊證明。拒絕統計採快取彙整，可能因快取淘汰而低估，不能當作完整安全事件日誌。

監控摘要隨既有交易原子更新，讀取使用 Firebase 即時訂閱，不每秒呼叫 Apps Script。UI 押注預覽每 1.6 秒最多更新一次且不阻塞點按；另標示未送出，不參與計分。每帳號最多 8 個連線回報槽，分頁採原子預約並使用 onDisconnect 清理。連線回報是非可信遙測，斷線判定有網路偵測延遲，不能證明有人正在操作。Spark 同時資料庫連線上限為 100（含分頁與後台）；維持免費方案，不啟用付費 Cloud Functions。

部署時更新資料庫規則、儲存及部署 `Code.gs`，執行 `verifyBackendRuntime`，再執行編輯器專用 `initializeMonitor`。初始化會核對既有稽核並建立摘要／轉分索引，只更新監控資料，不發分、不重跑開放補發、不更改餘額；v1.7.3 起初始化也會更新帳戶版本。新交易持續維護來源統計。`node scripts/monitor-preview.mjs` 在 localhost:4177 使用合成帳號預覽 UI，沒有正式登入或發分能力。

前端發布：修改後先執行 `npm run release`，再執行 `npm test` 與 `npm run check`。release 依 HTML、所有 JS／CSS、圖片與音效內容產生統一的 build 識別碼，同步更新 HTML 版本、各層模組引用、樣式／素材 URL 與 `version.json`。`check` 會拒絕尚未重建的版本資訊，避免忘記更新某個檔案的快取參數。不要手動修改 build。

啟動時以 `cache: no-store` 加獨立查詢參數讀取 `version.json`，若 HTML 已過期，先帶新版識別碼及時間參數重新載入，再啟動遊戲。開著的頁面每 30 秒、切回前景、重新連線或恢復頁面時再次檢查。發現新版會顯示提示，等待押注清除／本局及收分完成、贈送或其他視窗關閉、登入登出完成後自動更新。保留原網址的 LINE 參數，不清除登入、分數或其他瀏覽器資料；網路失敗不阻斷已載入的遊戲。同一分頁對同一新版 10 分鐘內最多自動重載兩次，避免發布暫時不同步造成迴圈。

首次導入的限制：未包含這個更新機制的舊頁面無法被遠端注入程式，需重新開啟一次帶新查詢參數的遊戲網址。之後的版本由上述機制更新。`tests/update-preview.html` 可在不登入的情況驗證「舊版偵測 → 等待本局 → 自動切換正式頁」。

Node.js 22 以上。npm install 後，npm run serve；在已允許的 http://localhost:4173/player.html 測試登入。不能以 file:// 開啟 ES modules。

- npm run build:backend：產生可部署的 Apps Script Code.gs。
- npm test：遊戲規則、伺服器指令驗證、防重放、冷卻時間、Apps Script 原子更新、免費額度及既有音效動畫。
- npm run check：所有 js 模組語法。
- npx -y firebase-tools@latest emulators:exec --only database --project demo-small-mary "npm run test:rules"：隔離重現舊版自選結果／偽造 bonus；驗證客戶端不能寫入分數或管理資料，保留帳號隔離、有限排行榜讀取與嚴格限制的本人連線遙測。

## 發布

GitHub Pages 使用 main 分支根目錄。Firebase 設定與規則在 firebase.json、firebase/database.rules.json；公開 SDK 設定在 js/firebase-config.js（不是管理員憑證）。

npx -y firebase-tools@latest deploy --only auth,database --project small-mary-vincenttuan

Google 登入授權網域包含 vincenttuan.github.io 與 localhost。手機 LINE 外部開啟及完整 Google 登入仍應在真實手機確認。

## 素材

assets/images、assets/sounds 來自使用者提供的「小瑪莉BAR台.rar」。原始素材保留，權利歸原權利人，本專案不另授予素材授權。ButtonBig-3d.png、ButtonSmall-3d.png、ButtonSpin-3d.png 僅去除按鈕外側背景，保留銀色底座、立體斜邊、陰影、文字及狀態顏色。

中獎音樂使用 Web Audio：真實點按或鍵盤操作時同步 resume AudioContext，提前載入 Bingo2B.mp3、uDo.mp3 與 Run.mp3，避免 Run 結束及雲端結算之後才建立新的音訊元素而遇到自動播放限制。所有圖案只依 bonus > 0 決定中獎提醒，不依水果位置區分。音樂載入／解鎖失敗時顯示「點一下恢復遊戲音樂」，不再靜默吞掉失敗。靜音、離開頁面或收分完成會取消待播放請求，避免較慢的音檔下載完成後突然補播。音樂來源與狀態記錄在機台的 data-music、data-music-status，便於診斷。

## 三款共用登入（v1.6.0）

大廳與三款遊戲共用同一 Google OAuth 入口，各自保留原 Firebase 專案、UID 與資料庫。小瑪莉沿用具名 App `small-mary` 和 browserLocalPersistence，不搬移帳號或積分。使用者點登入後，在記憶體中取得 Google credential 並分別登入三個 Firebase 專案；不把 token 放入網址或自訂儲存。登入全部完成才提示可切換；部分同步失敗持續顯示受影響遊戲與重試入口。登出三款會嘗試清除三個登入狀態，失敗可重試登出。

直接開遊戲會等待 Auth 確認，未登入自動顯示登入對話框，已登入不顯示。OAuth popup 僅由點擊 Google 按鈕啟動；可選稍後登入，再從頂部登入入口開啟。正式一次登入與跨站 session 驗收由大廳整合聊天室統一執行。共用來源為 `arcade-lobby/shared/arcade-auth.js`，本專案保存副本於 `js/arcade-auth.js`。

## 三遊戲監控中心（v1.7.0）

`monitor.html` 使用共用登入連接三個獨立 Firebase 專案，只對已驗證的 Google 開發者帳號 `vincenttuan@gmail.com` 訂閱監控資料。真正的讀取權限由各專案 RTDB Rules 執行；前端隱藏介面不是安全邊界。未登入、一般帳號、權限撤銷或監控讀取失敗會清空該專案快取並解除監聽。公開靜態 HTML 不含玩家資料。

上方三張卡片顯示各款連線、在線與玩家數；點選即在同頁切換。每款 UID、排名、帳目、詳情監聽和未確認管理命令都獨立。玩家在線優先、名次同分並列且跳號，搜尋可用名稱或 UID。摘要使用 child 事件更新，明細只訂閱正在查看的玩家，關閉或切換會解除訂閱；不掃描各專案的私有帳戶或牌堆。

小瑪莉保留既有發分、停權、轉分明細與分頁稽核。5PK／7PK 本版為監看模式，顯示已提交押注、牌局階段、最近結算、待收分、分數來源和風險提示；不提供發分、停權或轉分。兩款撲克由各自安全後端在帳戶 CAS 內記錄最近 32 筆成功操作，再發布可修復的遮蔽投影。舊資料以開始監控時餘額為基準，不補造歷史；高分或風險標記不代表已證實作弊。在線回報不是計分依據。

共同資料契約：`monitorPlayers/{uid}` 安全摘要、`presence/{uid}` 連線訊號、`monitorAlerts/{uid}` 可選提示。撲克 `auditEvents/{uid}` 為 `{schemaVersion,headRevision,oldestRevision,events:{slot0..slot31}}`。`serviceStatus.monitorCapabilities` 控制可用介面；兩款撲克值皆 false，後端也不接受管理命令。所有監控投影禁止瀏覽器寫入。

本機合成預覽：`node scripts/monitor-preview.mjs`，開啟 `http://127.0.0.1:4177/monitor.html`；加 `?role=student` 或 `?role=guest` 可驗證拒絕畫面。合成預覽不連接 Firebase、不提供有效管理 API。


## 連線恢復與載入改善（v1.7.1）

目前遊戲只等待自己的 Google 登入狀態初始化；其他兩款在背景確認，未知狀態顯示「確認中」而不誤報登出。既有帳號直接建立自己的 RTDB 訂閱，取消先做 serviceStatus 與 player 的兩次 get；斷線恢復時沿原訂閱同步。慢連線 12 秒後提示，帳號載入可直接重試，不必重新 Google 登入。Auth 初始化逾時提供重新載入按鈕。

後端 HTTP 包含 token 刷新最多等待 20 秒；不再 45 秒逾時後自動重送一次。逾時只表示結果未知，保留原 requestId 與 revision；權威即時回執可先確認結果。重試時已有匹配回執就不再發 POST，不用本機餘額猜測成功，也不自行退款。這是減少重複負載和改善故障恢復，並非縮短伺服器每次計分本身。

驗證：帳戶流程、斷線恢復、已提交回執、晚到 HTTP、登出隔離、初始化逾時與原 ID 重試均使用合成帳戶。2026-12-17 唯讀量測：RTDB serviceStatus 198/121 ms，Apps Script GET 健康端點 1843/1484 ms；健康端點不驗證玩家、不進計分鎖，不能作為交易耗時或多人壓測。正式後端仍使用 ScriptLock 保護帳務，普通指令鎖內為一次平行 status/player 讀取及一次原子多路徑寫入；免費平台冷啟動與多人排隊仍可能延遲。

此版本只發布前端穩定性修正，正式 Apps Script、權限、計分規則與遊戲開關不變，沒有發布跨遊戲轉帳、增加權限或建立續辦觸發器。


## 多人並行計分（v1.7.4）

普通遊戲不再持有全域 ScriptLock 等待網路。既有 owner OAuth 的單次寫入以官方 `auth_variable_override` 降權為伺服器專用身分；資料庫規則強制帳戶 revision 加一，並檢查分數、monitor、audit 同一份新資料。一次原子 PATCH 提交計分、回執、監控、稽核及必要的排行榜更新，不會部分成功。不同 UID 可並行；同 UID 的重複、舊分頁、晚到請求無法覆寫新版。一般 Google 帳號（包括開發者）沒有 server_write claim，仍不能由前端寫分數。伺服器驗證登入、抽選、賠率、冷卻及限額維持原邏輯；不將 OAuth token 回傳前端、不新增 scope 或使用者 custom claim。

一般動作在15秒服務狀態快取命中時約3次 UrlFetch：Google驗證1、本人帳戶即時讀1、原子提交1；冷快取或到期時4次。已成功原請求的重試，暖快取2次、冷快取3次且不寫入。普通非抽選動作包含7次Properties讀寫呼叫，真正抽選另讀DRAW_SECRET一次共8次；回執重試不讀亂數秘密。fetchAll每個URL都計數。錯誤監控、搜尋等路徑可能不同。這避免先前候選的帳戶CAS加投影約10次成本，並在暖快取較原正式4次少一次。減少的是不同玩家之間的串行網路等待，並非增加 Google 配額；沒有真人10～50人正式壓測，不能承諾固定加速倍數。

舊贈送、管理員發分／停權、編輯器補發仍從同一根快照規劃，以讀取時 ETag conditional PUT 整批原子提交。它們可能因其他玩家或在線訊號更新而衝突，須以原 requestId 重試，不可另造操作編號。所有會改 canonical 玩家紀錄的路徑都遞增 revision，包含監控初始化；初始化只改監控與版本、不改餘額。根 CAS 與普通 revision guarded PATCH 互相防止晚到覆寫。根批次仍讀全庫，僅用在低頻管理／舊贈送，後續可另行拆分；普通遊戲只讀本人帳戶。

逾時或 aborted 不清除前端 pending，不退款、不推測成功，保留原 requestId、revision 和操作內容。只有匹配的後端收據或確定回覆才能結案。若重試後伺服器已讀到更高版本且查無原回執，回覆 revision-conflict 讓使用者核對最新餘額再操作；不自動重下新單，避免永遠重試已過期版本。遊戲回執32筆、近期監控20筆的既有限制不變，不能宣稱無限歷史可回補。

全域鎖只短暫保護 Properties 額度計數，不包含 HTTP。每筆已驗證操作預留最多32次網路呼叫，結束後歸還未使用部分；執行意外終止保守保留預留額。18000次／台北日是**小瑪莉這個 Script 自己的內部預算**，仍有原3500操作成本上限；它不涵蓋其他兩款 Script、無效登入、編輯器診斷及 owner 的其他工具，不等同 Google 的帳號總配額，也不表示每天午夜 Google 額度恢復。部署時須與其他共用 owner 的專案協調分配，不能三款各以18000當作可用額度。只有真正UrlFetchApp.fetch/fetchAll拋出的明確單日錯誤才會建立暫緩紀錄；格式錯誤JSON不能偽造全站耗盡訊號，短時間限流、429或本專案預算不跨站傳播。已知耗盡時正快取拒絕為0 UrlFetch／0 Properties，快取淘汰則讀1次Properties確認；回覆剩餘retryAfterMs而非每點一次延長5分鐘。到期後以不含網路的短鎖領取最多6分鐘探測租期，避免多人同時恢復探測；晚到成功不得清掉較新的耗盡紀錄。不快取healthy/null，避免舊負快取蓋掉新耗盡訊號。Google是否恢復仍須真實成功呼叫判斷，不保證午夜或5分鐘後恢復。

候選 Rules 在 `firebase/database.concurrent.rules.json`，由 `scripts/build-concurrent-rules.mjs` 產生；日常 `firebase.json` 與明確的 `firebase.concurrent.json` 都指向已驗收的並行規則；原 `database.rules.json` 保留為產生規則的基底，不再直接部署。`backendChecks/concurrency-v2/{run}` 採相同 guard 且限定 server-only diagnostic_run claim；未登入、一般玩家和開發者前端皆不可讀寫。測試只使用合成帳戶，不更動真人分數。

serviceStatus快取只作前置提示；原子提交規則直接讀當下維護、每日領取開關與canonical停權狀態。gift/admin根快照不快取；編輯器修改服務狀態成功後會清除本Script的服務快取。身份、積分與成功回執不快取。搜尋連點限流移到資料庫讀取前，重複搜尋只花1次Google驗證。明顯過期／別專案／畸形JWT只作提前拒絕，0 UrlFetch；格式正確也必須每次由Google驗證，無自製簽章或成功身份快取。

共用前端 `js/arcade-quota.js` 原樣複製大廳模組；同origin三款共享最多5分鐘的有界暫緩，不存token/UID/指令、不自動POST、不清pending。`error.reason=google-urlfetch-daily` 且scope=owner才會傳播。已知本人或管理員回執優先完成；ok:true附quota仍視為成功。

本機驗證：整份 Apps Script VM 包含不同玩家並行、同帳戶同ID競爭、延遲請求、root batch 雙向衝突、原子顯示資料、回覆遺失及保留 requestId。Firebase emulator 另外實測真 Rules、REST auth_variable_override、實際後端 request builder、20帳戶並行、原子拒絕、完整遊戲／比大小／收分，以及所有既有前端防灌分規則。模擬器接受任意 OAuth bearer 為管理者，因此**正式 OAuth 可用性與隔離寫入已驗收；真人端到端延遲仍需另行量測**，不能以模擬器代替。

安全部署順序：
1. 先保存相同Code.gs草稿，由統一協調者只執行一次 `checkUrlFetchAvailability`：1次GET、無資料庫或Properties寫入、不產生驗收通過標記。若仍quota錯誤立即停止，不循環重試。成功後再協調預算，以既有授權部署候選Rules；不切正式endpoint。
2. 執行 `verifyConcurrentBackendRuntime`，只讀寫獨立 `backendChecks/concurrency-v2/{UUID}`，須取得含daily-commit-gate的schema2通過紀錄。最低版採3個合成帳戶、並行與衝突／停權／daily開關保護，共20次UrlFetch（含失敗嘗試及通過標記），並非真人端到端延遲。
3. `beginConcurrencyMaintenance` 保存原 gameEnabled／developerTesting／message，關閉新遊戲至少8分鐘；查核前版執行已結束及無未知寫入未確認，再切換同一 Apps Script deployment。僅時間經過不能取代執行紀錄查核。
4. `finishConcurrencyMaintenance` 核對等待時間與正式 GET 的 `storage:atomic-rules-v2`，恢復原旗標。再次確認公開端點及權限後才發布後端原始碼與相容前端 main／Pages。維護中若有失敗，保留原旗標備份供安全恢復。

2026-12-17 22:18（台北）首次隔離驗收曾遭Google單日UrlFetch額度拒絕，因此停止雲端測試。後續單次availability成功後，以20次UrlFetch完成schema2隔離驗收：3個合成帳戶、並行提交466ms，以及重複入帳、舊版本覆寫、停權／每日開關提交時保護皆通過。此數值不代表真人交易耗時，亦不能推算額度完整重設時間。維護保存原旗標並安排至少8分鐘排空。本版本不包含跨遊戲轉帳、續辦觸發器或新增OAuth scope；原專案未提交轉帳稿完整保留。

最低部署驗收成本為單次availability 1＋隔離runtime 20＋begin維護2＋finish恢復3＝26次Apps Script UrlFetch，另留異常查核餘裕。Rules/Pages的部署不透過Apps Script UrlFetch。實際正式切版與恢復結果另記於 apps-script/deployment.json。

官方參考：[Google Apps Script 配額](https://developers.google.com/apps-script/guides/services/quotas?hl=zh-tw)、[Firebase 管理端限權](https://firebase.google.com/docs/database/admin/start)、[官方 Go SDK 的 REST override](https://github.com/firebase/firebase-admin-go/blob/main/db/db.go)、[Firebase REST 原子更新與條件寫入](https://firebase.google.com/docs/database/rest/save-data)。

正式完成紀錄：同一 Apps Script 入口已更新至版本12；隔離schema2驗收通過，維護後確認執行中／暫停／延誤均0筆，已恢復原 `gameEnabled:true`、`developerTesting:false`，`backendStorageVersion:2`。本輪共26次Google UrlFetch，無真人下注或轉分。前端v1.7.4與預設規則配置一併更新。

## 最近24小時用量提醒（v1.7.5）

依驗證後的Google provider rawId，透過三款共用的owner-only `ArcadeUsage.recordUsage` Library累計外部呼叫嘗試。一般HTTP請求只回報一次，不增加UrlFetch；同一指令重試真的發出新呼叫仍計數。fetchAll按URL數計算，dispatch時記錄伺服器時間；包括辨識成功的Google驗證、失敗外連與catch監控寫入。不以局數、revision或本機時間推算。無法驗證身份的呼叫不歸人，GET健康與編輯器診斷不計玩家活動。

達1000次顯示至少1000次，僅提醒不封鎖、不修改餘額。由共用Library保留最新1000次的精確時間，按滾動24小時淘汰；本地到預估時間只顯示待更新，下次一般操作收到伺服器低於門檻才清除，不輪詢。Google配額暫緩與此個人提醒為不同機制。Library故障、缺provider rawId或統計無法確認，只回usage unavailable，不把已commit遊戲改為失敗。

遊戲可先由Firebase權威回執完成動畫，原本HTTP仍在原總時限內等待usage；不延遲遊戲ack、不重POST。晚到回覆只通知相同登入session，登出或切帳號後忽略。共用UI在機台／遊戲操作區下方、頁腳前，監控頁也有開發者自己的用量提醒。

已固定owner-only Library版本1（developmentMode:false），manifest只增加Library依賴，既有scope完全保留，無trigger。2026-12-18 17:53:05（台北）唯一一次 `verifyUsageLibraryRuntime` 雲端合成驗收回傳count600、warning:false、0 UrlFetch、playerDataModified:false；另外兩款接續300與100後，確認共用累計900／1000及達門檻提醒。17:57更新同一正式入口至後端13，單次健康GET核對usageVersion:1及atomic-rules-v2。無維護、無調整flags/rules/玩家牌局。307項本地測試及語法／版本檢查通過；`tests/usage-preview.html` 是無Firebase、無登入的合成手機介面驗收頁。

平台硬終止可能無法上報，這是已記錄呼叫嘗試而非Google完整帳單，也不回補上線前歷史。共同契約來源為arcade-lobby/shared/USAGE-CONTRACT.md。

## 開發者免費用量監控（v1.7.6）

`monitor.html` 的全局用量區以小瑪莉已驗證開發者session手動查詢，與目前選取的遊戲無關。`quotaStatus` 只接受 `{action:'quotaStatus'}`，每次需Google驗證（正常1 UrlFetch），再由伺服器檢查開發者；不使用發分回執、遊戲revision、pending指令、不讀寫RTDB。拒絕也不寫monitorAlerts。已知Google每日額度暫緩時0外連拒絕，未確認者驗證失敗也不能繞過身份檢查。

所有有實際外連的HTTP執行皆回報一次，包括匿名驗證失敗；個人1000次提醒只使用已驗證Google subject。只有實際typed daily UrlFetch錯誤才標記quotaExhausted，零外連暫緩不延長耗盡觀測。Library聚合不增加外連，Properties成本另計。Google實際剩餘永遠unknown；三款未都有至少24小時收集跨度時，不顯示估算剩餘。即使滿24小時，仍不含其他腳本與未回報活動，不能視為Google可用額度或推論重設時間。

統計讀取在本次attempt回報後，且必須取得Library的私有aggregateRecorded:true，回傳欄位經allowlist檢查，該旗標不傳給玩家。個人提醒成功但總量記帳失敗也不冒充最新統計。查詢故障保留舊snapshot並標示非即時；登出／換帳號清除私有畫面，晚回不跨session。沒有poll、頁籤切換查詢或自動重試。319項完整測試及語法／版本檢查通過；真Library原碼與Mary摘要檢查器的4項純記憶體串接也通過。純合成 `tests/quota-monitor-preview.html` 無Firebase/後端連線。

2026-12-18 18:26:17（台北）唯一+600隔離驗收通過，status:partial、actualRemaining/referenceRemaining皆null、0 UrlFetch、不改玩家。三站600→900→1000共用聚合通過後，18:29正式切換既有endpoint至後端14、固定Library3；健康GET核對quotaMonitorVersion:2。未修改scope、rules、flags或牌局，未啟用跨站轉帳與trigger。

Pages 50276691086成功，正式v1.7.6／build16ffa8c03d5dcbdd已確認。整合端以360px合成預覽驗證初始資料不足、收集跨度滿一天的參考估算、查詢失敗保留舊值、登出隱藏、無水平溢出及console錯誤。18:33–18:34只做一次正式開發者手動查詢，遭Google每日外連額度受限，UI正確提示無法驗證／取得最新用量，沒有假裝剩餘為0；已停止重試。**成功讀取正式summary的實機驗收尚未取得**，待額度恢復後由使用者手動更新，不能將合成驗收描述為正式成功查詢。
