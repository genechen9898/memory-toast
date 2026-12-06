# 自己部署：一步一步照做（全部免費、不用信用卡）

完成後的遊戲網址：`https://genechen9898.github.io/memory-toast/`

需要準備：Windows 電腦、[Node.js 22 以上](https://nodejs.org/)、[Git](https://git-scm.com/)、Google 帳號、Cloudflare 帳號、GitHub 帳號 `genechen9898`。

> 所有指令都在 **PowerShell** 執行，而且要先進到專案資料夾（解壓縮後的 `memory-toast` 資料夾）：
>
> ```powershell
> cd 你解壓縮的位置\memory-toast
> ```
>
> 然後安裝工具（只需一次）：
>
> ```powershell
> npm.cmd install
> ```

---

## 第 1 步：建立 Firebase 專案（網頁操作）

1. 開啟 https://console.firebase.google.com/ → **建立專案**。
   - 名稱：`memory-toast`（記下畫面顯示的**專案 ID**，例如 `memory-toast-1a2b3`，下面寫作 `專案ID`）。
   - Google Analytics：可以關閉。
   - **不要升級 Blaze 方案**，維持 Spark（免費）。
2. 左側 **建構 → Authentication** → 開始使用 → **登入方式** → 選「**匿名**」→ 啟用 → 儲存。
3. 左側 **建構 → Realtime Database** → 建立資料庫 → 位置選 **新加坡 (asia-southeast1)** → 「以**鎖定模式**啟動」→ 啟用。
4. 左上齒輪 **專案設定 → 一般** → 最下面「你的應用程式」→ 點 **`</>`**（網頁）→ 暱稱填 `trio` → 不要勾 Hosting → 註冊應用程式。
   畫面會出現一段 `const firebaseConfig = { apiKey: "...", ... }`，**先別關**，第 4 步會用到。
5. **專案設定 → 服務帳戶** → 「產生新的私密金鑰」→ 下載 JSON。
   ⚠️ 這個檔案是**機密**（等於資料庫管理員密碼）：存在「下載」資料夾就好，**不要放進專案資料夾、不要上傳 GitHub、不要傳給任何人**。

## 第 2 步：部署資料庫安全規則

```powershell
npx.cmd firebase login
```

- 「Enable Gemini…」→ 輸入 `n` 按 Enter；「Allow Firebase to collect…」→ `n` 按 Enter。
- 瀏覽器按「允許」，看到 `Success! Logged in as …` 即可。

```powershell
npx.cmd firebase deploy --only database --project 專案ID
```

看到 `Deploy complete!` 就成功。

## 第 3 步：部署 Cloudflare Worker（可信任的遊戲伺服器）

1. 到 https://dash.cloudflare.com/sign-up 註冊（免費）。
2. 用記事本打開 `worker\wrangler.toml`，把 `YOUR_PROJECT_ID` 兩處改成你的專案ID：

   ```toml
   FIREBASE_PROJECT_ID = "專案ID"
   DATABASE_URL = "https://專案ID-default-rtdb.asia-southeast1.firebasedatabase.app"
   ALLOWED_ORIGINS = "https://genechen9898.github.io"
   ```

   > `DATABASE_URL` 請和 Firebase → Realtime Database 頁面上方顯示的網址核對，一字不差。

3. 登入 Cloudflare：

   ```powershell
   npx.cmd wrangler login
   ```

   瀏覽器打開後 **2 分鐘內**按「Allow」。

4. 放入服務帳戶金鑰（加密保存在 Cloudflare，不會出現在程式碼裡）：

   ```powershell
   npx.cmd wrangler secret put FIREBASE_SERVICE_ACCOUNT --config worker/wrangler.toml
   ```

   - 如果問要不要建立新的 Worker，回答 `Y`。
   - 出現 `Enter a secret value:` 時：用記事本打開第 1 步下載的 JSON → Ctrl+A 全選 → Ctrl+C → 回 PowerShell **按滑鼠右鍵**貼上 → Enter。（畫面不會顯示內容，這是正常的。）

5. 部署：

   ```powershell
   npx.cmd wrangler deploy --config worker/wrangler.toml
   ```

   最後會顯示一個網址，例如 `https://memory-toast-api.xxxx.workers.dev`，記下來。
   在瀏覽器打開 `那個網址/health`，看到 `{"ok":true}` 之類的回應就代表伺服器活著。

## 第 4 步：填前端設定

用記事本打開 `js\firebase-config.js`，把上面的 `YOUR_...` 換掉（從第 1 步第 4 點的 firebaseConfig 複製）：

```js
export const PRODUCTION_CONFIG = {
  apiKey: '你的 apiKey',
  authDomain: '專案ID.firebaseapp.com',
  databaseURL: 'https://專案ID-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: '專案ID',
  appId: '你的 appId',
};

export const PRODUCTION_API_URL = 'https://memory-toast-api.xxxx.workers.dev';
```

> 這些 apiKey、appId 是公開識別碼，放在網頁上是正常的，不是機密。
> 注意：`PRODUCTION_API_URL` **結尾不要加斜線**。

## 第 5 步：上傳到 GitHub 並開啟 Pages

1. 到 https://github.com/new
   - Repository name：`memory-toast`
   - 選 **Public**（免費 Pages 需要公開）
   - **不要**勾 README、.gitignore、license → Create repository
2. 回到 PowerShell（專案資料夾內）：

   ```powershell
   git init -b main
   ```

   ```powershell
   git add -A
   ```

   ```powershell
   git status
   ```

   ⚠️ 檢查清單裡**沒有**任何 `.json` 金鑰檔（應該只有 `package.json`、`package-lock.json`、`firebase.json`、`database.rules.json`）。有其他 json 就先停下來把它移出資料夾。

   ```powershell
   git commit -m "記憶烤吐司 首次部署"
   ```

   ```powershell
   git remote add origin https://github.com/genechen9898/memory-toast.git
   ```

   ```powershell
   git push -u origin main
   ```

   第一次 push 會跳出 GitHub 登入視窗，選「Sign in with your browser」並授權。
3. GitHub repo 頁面 → **Settings → Pages** → Source：**Deploy from a branch** → Branch：`main`、資料夾 `/ (root)` → Save。
   等 1～2 分鐘，頁面上方會出現網址 `https://genechen9898.github.io/memory-toast/`。

## 第 6 步：允許 GitHub Pages 使用 Firebase 登入

Firebase 主控台 → **Authentication → 設定 → 授權網域** → 新增網域 → 輸入 `genechen9898.github.io` → 新增。

## 第 7 步：測試

1. 用電腦打開 `https://genechen9898.github.io/memory-toast/` → 建立房間。
2. 用手機（或另一個無痕視窗）開邀請連結加入；至少 3 人才能開始，可以再開一個無痕視窗或請朋友加入。
3. 能看到彼此、能開始遊戲、翻牌會同步，就完成了。

---

## 之後修改程式要怎麼更新？

- 改了網頁（`index.html`、`css/`、`js/`）：先更新版本號，手機才會抓到新檔案（不會卡在舊的快取）：

  ```powershell
  npm.cmd run stamp
  ```

  ```powershell
  git add -A
  ```

  ```powershell
  git commit -m "更新"
  ```

  ```powershell
  git push
  ```

- 改了伺服器（`worker/`）：`npx.cmd wrangler deploy --config worker/wrangler.toml`
- 改了安全規則（`database.rules.json`）：`npx.cmd firebase deploy --only database --project 專案ID`

## 常見問題

| 症狀 | 原因與解法 |
|---|---|
| PowerShell 說「已停用指令碼執行」 | 指令用 `npx.cmd`、`npm.cmd`（本文件已經這樣寫），不需要改系統設定 |
| 網頁顯示「多人連線尚未設定」 | `js/firebase-config.js` 還有 `YOUR_` 沒換掉，或還沒 push；若設定早就填好，是手機還在用舊快取：等 10 分鐘或重新整理頁面，之後每次更新記得先 `npm.cmd run stamp` |
| 建立房間時顯示「網路連線不穩」 | `PRODUCTION_API_URL` 打錯，或 Worker 沒部署成功（打開 `/health` 確認） |
| 建立房間時顯示 403 / 來源不允許 | `wrangler.toml` 的 `ALLOWED_ORIGINS` 不是 `https://genechen9898.github.io`（不能有結尾斜線、不能加 repo 路徑），改完要重新 `wrangler deploy` |
| 匿名登入失敗 / auth/unauthorized-domain | 第 1 步第 2 點沒啟用匿名，或第 6 步沒加授權網域 |
| 伺服器錯誤 500 | 服務帳戶 Secret 沒設或貼錯：重新做第 3 步第 4 點，再 `wrangler deploy` |
| 想看伺服器錯誤訊息 | `npx.cmd wrangler tail --config worker/wrangler.toml`，然後在網頁重現問題 |

## 費用

全部使用免費方案，**沒有綁信用卡就不可能被收費**；超過額度只會暫時無法使用，不會產生帳單。詳見 `README.md`「營運成本」。

## 尚未驗證

- 沒有在實體 iPhone／Android 上測試過（只做過瀏覽器模擬）。
- Cloudflare 正式環境的 CPU 時間限制要部署後才知道；若玩到一半常出現伺服器錯誤，用上面的 `wrangler tail` 看訊息。
- 詳見 `TEST_REPORT.md`。
