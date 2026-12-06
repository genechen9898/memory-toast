/**
 * 本機儲存（LocalStorage）
 *
 * 只儲存非敏感的本機設定與「最近加入的房間」：
 *   - 暱稱、頭像、音效、減少動畫
 *   - 房間代碼、房間名稱、座位權杖（用來在匿名身分遺失時取回自己的座位）
 * 絕不儲存任何牌面資訊（包含自己的手牌、其他玩家的隱藏牌）。
 * 多人遊戲的存檔一律保存在後端（serverGameState / gameSaves）。
 */

const KEY = 'memory-toast.v1';
const OLD_KEYS = ['trio.v1']; // 舊版名稱，讀到就搬過來後刪掉
const MAX_RECENT = 5;

const defaults = () => ({
  nickname: '',
  avatar: 'fox',
  sound: true,
  reducedMotion: false,
  recentRooms: [],
});

function safeStorage() {
  try {
    const k = '__memory_toast_test__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    // Safari 無痕模式等環境：退回記憶體
    const mem = {};
    return { getItem: (k) => mem[k] ?? null, setItem: (k, v) => (mem[k] = String(v)), removeItem: (k) => delete mem[k] };
  }
}
const store = safeStorage();
for (const old of OLD_KEYS) {
  const v = store.getItem(old);
  if (v != null) {
    if (store.getItem(KEY) == null) store.setItem(KEY, v);
    store.removeItem(old);
  }
}

/** 清除這台裝置上本遊戲的所有資料（暱稱、頭像、設定、最近房間） */
export function clearAll() {
  store.removeItem(KEY);
  for (const old of OLD_KEYS) store.removeItem(old);
}

export function load() {
  try {
    const raw = JSON.parse(store.getItem(KEY) || '{}');
    return { ...defaults(), ...raw };
  } catch {
    return defaults();
  }
}

export function save(patch) {
  const next = { ...load(), ...patch };
  // 防呆：不允許任何欄位包含牌面資料
  delete next.hand;
  delete next.cards;
  delete next.state;
  store.setItem(KEY, JSON.stringify(next));
  return next;
}

export function getPrefs() {
  const s = load();
  return { nickname: s.nickname, avatar: s.avatar, sound: s.sound, reducedMotion: s.reducedMotion };
}

export function setPrefs(p) {
  return save(p);
}

export function rememberRoom({ roomId, name, seatToken }) {
  const s = load();
  const prev = s.recentRooms.find((r) => r.roomId === roomId) || {};
  const entry = { roomId, name: name || prev.name || '', seatToken: seatToken || prev.seatToken || null, at: Date.now() };
  const list = [entry, ...s.recentRooms.filter((r) => r.roomId !== roomId)].slice(0, MAX_RECENT);
  save({ recentRooms: list });
}

export function forgetRoom(roomId) {
  const s = load();
  save({ recentRooms: s.recentRooms.filter((r) => r.roomId !== roomId) });
}

export function recentRooms() {
  // 房間預設保留 7 天，超過的本機紀錄不再顯示
  const cutoff = Date.now() - 7 * 86400000;
  return load().recentRooms.filter((r) => r.at > cutoff);
}

export function seatTokenFor(roomId) {
  return load().recentRooms.find((r) => r.roomId === roomId)?.seatToken || null;
}
