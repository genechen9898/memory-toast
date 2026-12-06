# 記憶烤吐司 — 多人即時連線網頁桌遊

3～6 人即時連線的記憶推理數字牌遊戲。免註冊、免下載，手機與電腦瀏覽器都能玩。
卡牌圖案、Logo 與音效皆為原創（幾何插畫＋Web Audio 即時合成），未使用任何商業美術素材。

**完全免費、不需要信用卡**：Firebase Spark 免費方案 ＋ Cloudflare Workers 免費方案 ＋ GitHub Pages。

| 檔案 | 用途 |
|---|---|
| `index.html` | **正式多人連線版**入口（需完成下方設定） |
| `standalone.html` | **離線預覽版**：直接雙擊開啟，只能玩單機練習，CSP 禁止一切網路連線 |

> ⚠️ `standalone.html` 不是多人連線版本。

---

## 架構

```
瀏覽器（GitHub Pages）                 Cloudflare Worker（免費）          Firebase（Spark 免費）
┌─────────────────────┐  HTTPS + ID Token  ┌──────────────────────┐  REST  ┌──────────────────────┐
│ index.html + js/     │ ─────────────────▶ │ 驗證 Firebase ID Token │ ─────▶ │ Realtime Database     │
│ 匿名登入（Firebase）  │                    │ 洗牌／發牌／翻牌驗證   │        │  serverGameState（僅後端）│
│ 只讀：公開狀態、自己手牌│ ◀───── 即時同步 ───────────────────────────────── │  publicGameState      │
└─────────────────────┘                    └──────────────────────┘        │  privateHands/{uid}   │
                                                                          └──────────────────────┘
```

- **伺服器權威**：玩家只能送出「意圖」，由 Worker 驗證身分（Firebase ID Token，RS256 簽章）後，以 RTDB **ETag 條件寫入**做原子交易套用規則。
- **資料分離**：完整牌組只在 `serverGameState`（安全規則禁止所有玩家讀寫），公開狀態不含任何未公開牌值或 cardId，私人手牌只有本人可讀。
- **一致性**：每個操作帶 `playerId(取自驗證)`、`roomId`、`gameId`、`actionId`、`turnId`、`expectedVersion`、`actionType`、`targetId`、`timestamp`；重複 actionId 冪等處理，版本／回合／局號不符一律拒絕。
- **機密**：Firebase 服務帳戶金鑰只存在 Cloudflare 的加密 Secret 中，不會出現在前端或 repo。

```
index.html / css/ / js/   前端（js/game-engine.js 為前後端共用規則引擎）
worker/src/index.js       Worker 進入點（CORS、驗證、路由、每日清除排程）
worker/src/core.js        可信任的遊戲邏輯（房間、翻牌、存檔、投票、斷線、座位恢復、速率限制）
worker/src/auth.js        Firebase ID Token 驗證
worker/src/rtdb.js        Realtime Database REST（服務帳戶授權、ETag 交易）
worker/wrangler.toml      Worker 設定
database.rules.json       Realtime Database 安全規則
firebase.json             規則部署與 Emulator 設定
tests/                    單元、Emulator 整合、Playwright 端對端測試
TEST_REPORT.md            實際測試報告
```

> 與原始規格的差異：規格列出的 `functions/index.js`（Cloud Functions）需要 Blaze 付費方案，因此改由 `worker/`（Cloudflare Workers）擔任「其他可信任的伺服器端遊戲引擎」。

### 資料節點與權限

| 節點 | 讀取 | 寫入 |
|---|---|---|
| `rooms/{id}`、`players/{id}`、`publicGameState/{id}`、`gameResults/{id}` | 房間成員 | 僅後端 |
| `presence/{id}/{uid}` | 房間成員 | 本人（僅 `online`、`lastChanged`） |
| `privateHands/{id}/{uid}` | **僅本人** | 僅後端 |
| `serverGameState`、`gameActions`、`gameSaves`、`serverSecrets`、`recoveryCodes`、`rateLimits` | 無 | 僅後端 |

---

## 本機開發與測試

需求：Node.js 22.12 以上、Java 21（Firebase Database Emulator 需要）。

```powershell
npm install
```

```powershell
npx playwright install chromium webkit
```

```powershell
npm test
```

依序執行：單元測試 → Emulator 整合測試 → Playwright 端對端測試。

本機遊玩（開多個瀏覽器或無痕視窗當作不同玩家）：

```powershell
npm run emulators
```

然後開啟 http://127.0.0.1:5050 。

> 本機測試預設在 Node.js 上執行 Worker 程式碼（`scripts/worker-node-server.mjs`），因為 Windows 的「智慧型應用程式控制」會封鎖 Cloudflare 未簽章的 `workerd.exe`。若你的電腦可以執行 workerd，設定環境變數 `USE_WRANGLER=1` 即改用 `wrangler dev`。

> Windows PowerShell 若出現「已停用指令碼執行」，請把 `npx`、`npm` 改成 `npx.cmd`、`npm.cmd`。

---

## 部署教學（全部免費）

### 1. Firebase（Spark 免費方案）

1. 到 [Firebase 主控台](https://console.firebase.google.com/) 建立專案，**不要升級 Blaze**。
2. **Authentication** → 開始使用 → 登入方式 → 啟用「**匿名**」。
3. **Realtime Database** → 建立資料庫 → 位置 `asia-southeast1`（新加坡）→ 鎖定模式。
4. **專案設定 → 一般** → 新增網頁應用程式 → 把設定值填入 `js/firebase-config.js` 的 `PRODUCTION_CONFIG`（公開識別碼，不是密鑰）。
5. **專案設定 → 服務帳戶** → 「產生新的私密金鑰」，下載 JSON。**這個檔案是機密**，不要放進專案資料夾、不要上傳 GitHub。
6. 部署安全規則：

   ```powershell
   npx.cmd firebase login
   ```

   ```powershell
   npx.cmd firebase deploy --only database --project 你的專案ID
   ```

### 2. Cloudflare Workers（免費方案）

1. 到 https://dash.cloudflare.com/sign-up 註冊（免費，不需要信用卡）。
2. 修改 `worker/wrangler.toml` 的 `[vars]`：`FIREBASE_PROJECT_ID`、`DATABASE_URL`、`ALLOWED_ORIGINS`（你的 GitHub Pages 網址，例如 `https://yourname.github.io`）。
3. 登入並設定服務帳戶 Secret（貼上第 1 步下載的 JSON 全部內容）：

   ```powershell
   npx.cmd wrangler login
   ```

   ```powershell
   npx.cmd wrangler secret put FIREBASE_SERVICE_ACCOUNT --config worker/wrangler.toml
   ```

4. 部署：

   ```powershell
   npx.cmd wrangler deploy --config worker/wrangler.toml
   ```

5. 把顯示的網址（例如 `https://memory-toast-api.你的子網域.workers.dev`）填入 `js/firebase-config.js` 的 `PRODUCTION_API_URL`。

### 3. GitHub Pages（免費）

1. 在 GitHub 建立 **Public** repository，把專案推上去（`.gitignore` 已排除 `node_modules` 與機密檔）。
2. Repository → Settings → Pages → Deploy from a branch → `main`、`/ (root)`。
3. 網址：`https://<帳號>.github.io/<repo>/`；邀請連結：`…/index.html?room=826315`。
4. Firebase → Authentication → 設定 → **授權網域** → 加入 `<帳號>.github.io`。

---

## 營運成本

| 服務 | 免費額度 | 超過時 |
|---|---|---|
| Cloudflare Workers Free | 每天 10 萬次請求、每次請求 10 ms CPU | 當天後續請求失敗，**不會收費** |
| Firebase Spark：Realtime Database | 同時連線 100、儲存 1 GB、每月下載 10 GB | 資料庫暫停服務直到下個月，**不會收費** |
| Firebase Spark：匿名登入 | 免費 | — |
| GitHub Pages | 公開 repo 免費 | — |

每局約 150 次操作，每天 10 萬次請求約等於 600 局以上；**Spark 同時連線上限 100**，約等於同時 20～25 個 4 人房間。朋友間使用 **每月 NT$0，且不可能被意外收費**。額度數字以各服務官方頁面為準。

---

## 遊戲功能摘要

- 大廳：暱稱與頭像、建立／加入房間、繼續上次遊戲、座位恢復碼、規則、音效與減少動畫、單機練習。
- 房間：名稱、人數 3～6、簡易／標準、團隊（4／6 人）、回合時限（預設不限時）、音效、展示時間（預設 2.5 秒）、六位數代碼、邀請連結、Web Share API、複製連結、在線狀態、房主、準備狀態。
- 遊戲：最大／最小牌按鈕、只能點自己的最大最小牌、3D 翻牌、成功彩帶與音效、失敗柔和提示、勝利畫面、桌面保留空位、無永久歷史紀錄。
- 存檔：每次操作自動存檔、房主手動存檔（保留 5 筆）、暫停／恢復、恢復存檔。
- 斷線：目前回合玩家離線自動暫停並保留翻牌、重連自動恢復、房主離線逾時自動移交、離線不公開手牌。
- 重設：重新開局、返回大廳、重設房間；遊戲進行中需所有在線玩家同意。
- 安全：匿名身分、ID Token 驗證、最小權限規則、CORS 白名單、XSS 防護、速率限制（uid＋IP）、一次性座位恢復碼。團隊模式不提供聊天。

尚未完成或無法驗證的項目請見 `TEST_REPORT.md`。
