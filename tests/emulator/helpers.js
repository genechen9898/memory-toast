// Firebase Emulator 整合測試共用工具：每位玩家都是獨立的 Firebase App + 匿名身分
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, get, set, serverTimestamp } from 'firebase/database';
import { randomUUID } from 'node:crypto';

export const PROJECT = 'demo-trio';
export const NS = 'demo-trio-default-rtdb'; // 與安全規則套用的命名空間一致
const DB_HOST = 'http://127.0.0.1:9000';
const API = 'http://127.0.0.1:8787';
const config = { apiKey: 'demo-api-key', authDomain: `${PROJECT}.firebaseapp.com`, projectId: PROJECT, databaseURL: `${DB_HOST}/?ns=${NS}`, appId: '1:1:web:1' };

const apps = [];

export async function createClient(label = 'p') {
  const app = initializeApp(config, `${label}-${randomUUID()}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getDatabase(app);
  connectDatabaseEmulator(db, '127.0.0.1', 9000);
  const cred = await signInAnonymously(auth);
  // 呼叫 Cloudflare Worker（本機 wrangler dev），附上 Firebase ID Token
  const callApi = async (body) => {
    const token = await cred.user.getIdToken();
    const r = await fetch(`${API}/api`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok || j.error) {
      const e = new Error(`${j.error?.message} [${r.status}]`);
      e.code = j.error?.code;
      e.details = j.error?.details;
      throw e;
    }
    return j.result;
  };
  const client = {
    app,
    db,
    uid: cred.user.uid,
    label,
    call: (op, data = {}) => callApi({ op, ...data }),
    read: async (path) => (await get(ref(db, path))).val(),
    write: (path, v) => set(ref(db, path), v),
    online: (roomId, on = true) => set(ref(db, `presence/${roomId}/${cred.user.uid}`), { online: on, lastChanged: serverTimestamp() }),
    pub: async (roomId) => {
      const v = (await get(ref(db, `publicGameState/${roomId}`))).val();
      return v ? JSON.parse(v.data) : null;
    },
    hand: async (roomId, uid = cred.user.uid) => {
      const v = (await get(ref(db, `privateHands/${roomId}/${uid}`))).val();
      return v ? JSON.parse(v.data) : null;
    },
  };
  return client;
}

export async function cleanupClients() {
  await Promise.all(apps.splice(0).map((a) => deleteApp(a).catch(() => {})));
}

/** 以管理者身分（模擬器 owner token）讀寫，用於檢查與佈置測試資料 */
export async function adminGet(path) {
  const r = await fetch(`${DB_HOST}/${path}.json?ns=${NS}`, { headers: { Authorization: 'Bearer owner' } });
  return r.json();
}
export async function adminPut(path, value) {
  const r = await fetch(`${DB_HOST}/${path}.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(value) });
  if (!r.ok) throw new Error(await r.text());
}
export async function adminState(roomId) {
  const v = await adminGet(`serverGameState/${roomId}`);
  return v ? JSON.parse(v.data) : null;
}
export async function adminSetState(roomId, state) {
  await adminPut(`serverGameState/${roomId}`, { v: state.version, gameId: state.gameId, data: JSON.stringify(state), savedAt: Date.now() });
}

export async function expectReject(promise, pattern) {
  try {
    await promise;
  } catch (e) {
    const msg = `${e.code || ''} ${e.message || ''}`;
    if (pattern && !pattern.test(msg)) throw new Error(`錯誤訊息不符：${msg}`);
    return e;
  }
  throw new Error('預期被拒絕，但操作成功了');
}

/** 建立房間並讓其他玩家加入、準備、開始 */
export async function setupGame(n, settings = {}) {
  const host = await createClient('host');
  const { roomId, seatToken } = await host.call('createRoom', { nickname: '房主', avatar: 'fox', settings: { maxPlayers: Math.max(n, 3), ...settings } });
  host.seatToken = seatToken;
  const players = [host];
  for (let i = 1; i < n; i++) {
    const c = await createClient(`p${i}`);
    const r = await c.call('joinRoom', { roomId, nickname: `玩家${i}`, avatar: 'cat' });
    c.seatToken = r.seatToken;
    players.push(c);
  }
  await Promise.all(players.map((p) => p.online(roomId, true)));
  await Promise.all(players.slice(1).map((p) => p.call('setReady', { roomId, ready: true })));
  const { gameId } = await host.call('startGame', { roomId });
  const byUid = Object.fromEntries(players.map((p) => [p.uid, p]));
  return { roomId, gameId, host, players, byUid };
}

export function actionId() {
  return randomUUID();
}

export async function act(client, roomId, extra) {
  const pub = await client.pub(roomId);
  return client.call('action', {
    roomId,
    gameId: pub.gameId,
    turnId: pub.turn.turnId,
    expectedVersion: pub.version,
    actionId: actionId(),
    timestamp: Date.now(),
    ...extra,
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
