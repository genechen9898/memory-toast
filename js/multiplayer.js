/**
 * 多人連線：Firebase 匿名驗證 + Realtime Database 即時同步 + 可信任後端（Cloudflare Worker）呼叫。
 * Firebase SDK 以動態 import 從官方 CDN 載入，單機模式不需要網路。
 */
import { getFirebaseSetup, FIREBASE_SDK_VERSION } from './firebase-config.js?v=5ad8cd3117';

const CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
let conn = null;

export function isConfigured() {
  return getFirebaseSetup().configured;
}

/** 建立連線（只會初始化一次） */
export function connect() {
  if (!conn) conn = doConnect().catch((e) => {
    conn = null;
    throw e;
  });
  return conn;
}

async function doConnect() {
  const setup = getFirebaseSetup();
  if (!setup.configured) throw new Error('多人連線尚未設定：請依照 README 填寫 js/firebase-config.js');
  const [appMod, authMod, dbMod] = await Promise.all([
    import(`${CDN}/firebase-app.js`),
    import(`${CDN}/firebase-auth.js`),
    import(`${CDN}/firebase-database.js`),
  ]);
  const app = appMod.initializeApp(setup.config);
  const auth = authMod.getAuth(app);
  const db = dbMod.getDatabase(app);
  if (setup.useEmulator) {
    const host = setup.emulatorHost;
    authMod.connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    dbMod.connectDatabaseEmulator(db, host, 9000);
  }
  // 等待既有的匿名身分（重新整理後沿用同一個 uid），沒有才建立新的
  await auth.authStateReady();
  if (!auth.currentUser) await authMod.signInAnonymously(auth);
  const uid = auth.currentUser.uid;

  let offset = 0;
  dbMod.onValue(dbMod.ref(db, '.info/serverTimeOffset'), (s) => (offset = s.val() || 0));
  const connectedListeners = new Set();
  let connected = false;
  dbMod.onValue(dbMod.ref(db, '.info/connected'), (s) => {
    connected = !!s.val();
    connectedListeners.forEach((f) => f(connected));
  });

  /** 呼叫後端：附上 Firebase ID Token，由 Worker 驗證身分 */
  async function call(op, data = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const token = await auth.currentUser.getIdToken();
      const r = await fetch(`${setup.apiUrl}/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ op, ...data }),
        signal: ctrl.signal,
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || body.error) {
        // 免費額度用完或流量過大時，Cloudflare 會回非 JSON 的錯誤頁
        const busy = !body.error && (r.status === 429 || r.status === 503);
        const e = new Error(body.error?.message || (busy ? '目前玩家太多，伺服器忙碌中，請稍後再試' : `伺服器錯誤（${r.status}）`));
        e.code = body.error?.code || 'internal';
        e.details = body.error?.details;
        throw e;
      }
      return body.result;
    } catch (e) {
      throw friendlyError(e);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 訂閱房間所有相關節點，合併後回呼 */
  function watchRoom(roomId, cb) {
    const snap = { room: undefined, players: undefined, presence: {}, pub: null, hand: null, error: null };
    const unsubs = [];
    const fire = () => cb({ ...snap });
    const sub = (path, key, parse) => {
      unsubs.push(
        dbMod.onValue(
          dbMod.ref(db, path),
          (s) => {
            const v = s.val();
            snap[key] = parse ? (v ? parse(v) : null) : v;
            fire();
          },
          (err) => {
            snap.error = err;
            fire();
          },
        ),
      );
    };
    sub(`rooms/${roomId}`, 'room');
    sub(`players/${roomId}`, 'players');
    sub(`presence/${roomId}`, 'presence');
    sub(`publicGameState/${roomId}`, 'pub', (v) => JSON.parse(v.data));
    sub(`privateHands/${roomId}/${uid}`, 'hand', (v) => JSON.parse(v.data));
    return () => unsubs.forEach((u) => u());
  }

  /** 在線狀態：連線時寫入 online:true，斷線時由伺服器自動寫入 online:false */
  function startPresence(roomId, onChange) {
    const r = dbMod.ref(db, `presence/${roomId}/${uid}`);
    const goOnline = async () => {
      try {
        await dbMod.onDisconnect(r).set({ online: false, lastChanged: dbMod.serverTimestamp() });
        await dbMod.set(r, { online: true, lastChanged: dbMod.serverTimestamp() });
        onChange?.();
      } catch {
        /* 尚未成為成員或權限不足時略過 */
      }
    };
    const listener = (isOn) => isOn && goOnline();
    connectedListeners.add(listener);
    if (connected) goOnline();
    const onVis = () => document.visibilityState === 'visible' && connected && goOnline();
    document.addEventListener('visibilitychange', onVis);
    return async (markOffline = true) => {
      connectedListeners.delete(listener);
      document.removeEventListener('visibilitychange', onVis);
      if (markOffline) {
        try {
          await dbMod.onDisconnect(r).cancel();
          await dbMod.set(r, { online: false, lastChanged: dbMod.serverTimestamp() });
        } catch {
          /* ignore */
        }
      }
    };
  }

  return {
    uid,
    call,
    watchRoom,
    startPresence,
    serverNow: () => Date.now() + offset,
    isConnected: () => connected,
    onConnectedChange: (f) => {
      connectedListeners.add(f);
      return () => connectedListeners.delete(f);
    },
  };
}

function friendlyError(e) {
  const code = String(e?.code || '');
  let message = e?.message || '發生未知錯誤';
  if (e?.name === 'AbortError' || code.includes('unavailable') || code.includes('deadline-exceeded') || /network|Failed to fetch|Load failed/i.test(message)) message = '網路連線不穩或伺服器忙碌中，請稍後再試';
  else if (code.includes('internal') && !/[一-鿿]/.test(message)) message = '伺服器暫時無法處理，請稍後再試';
  const err = new Error(message);
  err.code = code;
  err.engineCode = e?.details?.engineCode;
  return err;
}

export function newActionId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
