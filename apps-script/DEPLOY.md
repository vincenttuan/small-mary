# 免費安全後端部署

使用現有 Firebase Spark 與 Google Apps Script，不開通 Blaze，不啟用付費 Cloud Functions。

1. 以擁有 Firebase 專案管理權限的 vincenttuan@gmail.com 建立 Apps Script 專案，名稱「小瑪莉安全計分」。
2. 將本目錄 Code.gs 放入程式碼編輯器。開啟專案設定的「在編輯器中顯示 appsscript.json」，以本目錄同名檔內容替換。
3. 執行 setupBackend，完成 Google 授權。這只建立隨機抽選秘密及測試讀取，沒有啟用遊戲。
4. 部署為網頁應用程式：「以我執行」，存取為「所有人」。公開入口內部仍會驗證 Firebase Google ID token；不能靠網址直接計分。
5. 使用部署的 /exec 網址測試 GET 健康狀態與無效登入的 POST 拒絕。
6. 管理員將 serviceStatus 設為 {gameEnabled:false,apiUrl:"https://script.google.com/macros/s/.../exec",version:2,message:"安全升級中"}。
7. 在編輯器執行 verifyBackendRuntime，使用 backendChecks 下的合成資料驗證實際 Google 執行環境、Firebase 往返、押分、結算、猜大小與防重複；不變更任何玩家紀錄。
8. 發布新版 player.html，將 serviceStatus.developerTesting 設為 true，在 gameEnabled=false 期間僅允許經 Google 驗證的指定開發者帳號測試。正式玩家仍暫停；玩家不能更改此設定或透過前端偽造開發者身分。
9. 完成部署後的 Google 登入、押注、Run、猜大小、Score 及失敗重試測試，才由管理員將 gameEnabled 改為 true，並移除 developerTesting。

Code.gs 由 npm run build:backend 產生。修改 server/engine.js、server/apps-script-adapter.js 或共用遊戲規則後重新產生、測試，再建立 Apps Script 新版本部署。

## 第一階段重新開放與一次補發

1. 發布含補發通知的新前端，維持 `gameEnabled=false`。
2. 將新版 Code.gs 儲存至同一 Apps Script 專案，執行 `verifyBackendRuntime`。此測試只寫入私有 `backendChecks` 合成資料，包含補發與重跑去重。
3. 執行 `previewReopeningGrant` 核對人數與總額；不寫玩家資料。
4. 執行 `grantReopening200`。在共用 ScriptLock 內原子提交所有既有帳號每人 200 點及相關紀錄，讀回核對。活動編號固定，網路回覆不確定時可安全重跑。
5. 補發與前端驗證通過後，執行 `reopenAfterRewardVerification`。必須已有完整補發紀錄及一天內含補發測試的隔離驗收才會設 `gameEnabled=true`、`developerTesting=false`。

以上管理員函式不在公開 HTTP 指令清單內，玩家不能呼叫補發、指定金額或變更活動名單。既有第 4 版公開計分 API 已保留額外帳號欄位，可與補發收據相容；此階段不需要更換公開部署網址或放寬資料庫規則。

## 第二階段每日打卡

新版公開後端新增 `checkIn` 指令。先儲存 Code.gs 並執行 `verifyBackendRuntime`，確認合成資料打卡、同日拒絕、台灣午夜換日及操作重放通過；更新既有網頁應用程式部署至新版本。正式 HTTP 必須通過 `scripts/probe-backend.py` 的打卡身分／金額／日期拒絕檢查，再執行編輯器專用 `enableDailyCheckIn`，設 `serviceStatus.dailyCheckInEnabled=true`。前端只有在此旗標為 true 且帳號可用時才顯示打卡按鈕；遊戲不需暫停。不要再次執行第一階段補發。

## 免費額度與權限

擁有者的 OAuth token 只在 Apps Script 伺服器內使用，不會傳給玩家。抽選秘密位於 Script Properties，不進入 GitHub。Firebase 客戶端不能寫入分數、交易或管理資料，包含開發者帳號；只允許符合型別／長度／時間限制的本人連線與押注預覽。開發者補分及後台發放也只由後端執行。

後端每日最多接受 3500 次操作（不是 3500 局），留出 URL Fetch 免費額度餘裕；達上限就停止計分並保留存檔，不切換至前端計分，也不自動開通付費。外部登入驗證、拒絕的請求與其他 Apps Script 專案也可能使用同一帳號配額；無法承諾抵抗大量阻斷服務攻擊。Google 配額變更時需重新評估。

舊版未結算 pending 局會保留並要求人工確認，不能拿舊版自選結果直接結算。既有餘額與已產生 bonus 保留為未經證實的升級基準，不會自動刪除或視為作弊。

官方參考：[Apps Script 配額](https://developers.google.com/apps-script/guides/services/quotas)、[網頁應用程式](https://developers.google.com/apps-script/guides/web)、[Firebase REST 驗證](https://firebase.google.com/docs/database/rest/auth)。
