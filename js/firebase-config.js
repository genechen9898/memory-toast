/**
 * Firebase 前端設定
 *
 * 這裡的 apiKey 等數值是 Firebase「網頁應用程式識別碼」，本來就會公開在前端，並不是管理金鑰。
 * 真正的安全性由「匿名驗證 + 資料庫安全規則 + Cloudflare Worker 伺服器驗證」保證。
 * 請勿把服務帳戶金鑰（service account JSON）或任何 Admin 憑證放進前端。
 *
 * 設定方式：Firebase 主控台 → 專案設定 → 一般 → 你的應用程式 → SDK 設定與配置，
 * 把下面 PRODUCTION_CONFIG 的 YOUR_... 替換成你的值。詳見 README.md。
 */

export const FIREBASE_SDK_VERSION = '13.4.0';

export const PRODUCTION_CONFIG = {
  apiKey: "AIzaSyCDqqGBB-3r1bv9KRuWcXR3-Iojr9bD8XY",
  authDomain: "memory-toast-763ce.firebaseapp.com",
  databaseURL: "https://memory-toast-763ce-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "memory-toast-763ce",
  storageBucket: "memory-toast-763ce.firebasestorage.app",
  messagingSenderId: "487636370544",
  appId: "1:487636370544:web:f687faca21f386c4e260b5",
  measurementId: "G-VPJ37X6MWW"
};

/** 可信任後端（Cloudflare Worker）網址：部署後填入，例如 https://memory-toast-api.<你的子網域>.workers.dev */
export const PRODUCTION_API_URL = 'https://memory-toast-api.genechen9898.workers.dev';

/** 本機開發：自動連線 Firebase Emulator Suite（網址加上 ?prod=1 可強制使用正式環境） */
const EMULATOR_CONFIG = {
  apiKey: 'demo-api-key',
  authDomain: 'demo-trio.firebaseapp.com',
  databaseURL: 'http://127.0.0.1:9000/?ns=demo-trio-default-rtdb',
  projectId: 'demo-trio',
  appId: '1:1:web:demo',
};

export function getFirebaseSetup() {
  // standalone.html（離線預覽版）強制停用多人連線，避免被誤認為正式連線版本
  if (globalThis.TRIO_STANDALONE) return { config: null, apiUrl: null, useEmulator: false, configured: false, standalone: true, emulatorHost: '' };
  const host = typeof location !== 'undefined' ? location.hostname : '';
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const useEmulator = isLocal && !params.has('prod');
  const config = useEmulator ? EMULATOR_CONFIG : PRODUCTION_CONFIG;
  const apiUrl = useEmulator ? `http://${host}:8787` : PRODUCTION_API_URL;
  const configured = useEmulator || ![...Object.values(PRODUCTION_CONFIG), PRODUCTION_API_URL].some((v) => String(v).includes('YOUR_'));
  return { config, apiUrl, useEmulator, configured, emulatorHost: host || '127.0.0.1' };
}
