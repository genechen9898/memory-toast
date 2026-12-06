/**
 * 記憶烤吐司 — 可信任的後端遊戲邏輯（平台無關）
 *
 * 伺服器權威：洗牌、發牌、翻牌驗證、得分、勝利判定、回合、存檔與恢復，全部在這裡執行。
 * 前端只能送出意圖（op），不能直接寫入遊戲狀態。資料庫存取透過 db 介面（見 rtdb.js）。
 *
 * 資料節點（Realtime Database）
 *   rooms/{roomId}                 房間公開資訊（成員可讀）
 *   players/{roomId}/{uid}         玩家身分與座位（成員可讀）
 *   presence/{roomId}/{uid}        在線狀態（玩家只能寫自己的）
 *   publicGameState/{roomId}       公開遊戲狀態（成員可讀）
 *   privateHands/{roomId}/{uid}    私人手牌（只有本人可讀）
 *   serverGameState/{roomId}       完整遊戲狀態（僅後端）
 *   gameActions/{roomId}/{gameId}  操作紀錄（僅後端）
 *   gameSaves/{roomId}/{saveId}    存檔（僅後端）
 *   gameResults/{roomId}/{gameId}  遊戲結果（成員可讀）
 *   serverSecrets/{roomId}/{uid}   座位恢復權杖雜湊（僅後端）
 *   recoveryCodes/{roomId}/{hash}  一次性座位恢復碼（僅後端）
 *   rateLimits/{key}/{kind}        速率限制計數（僅後端）
 *
 * 電腦玩家：players 裡 uid 以 "bot_" 開頭、isBot = true 的座位。由伺服器代為出牌（botStep），
 * 只使用公開狀態、自己的手牌，以及存在 serverGameState.botMem 裡、自己親眼看過的記憶。
 */
import * as E from '../../js/game-engine.js';
import { createBotMemory, observe, chooseAction, chooseSwap, cleanLevel } from '../../js/bot.js';

const DAY = 86400000;

export class ApiError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
const err = (code, message, details) => new ApiError(code, message, details);

// ---------------------------------------------------------------------------
// 密碼學工具（Web Crypto）
// ---------------------------------------------------------------------------

export function randInt(n) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n;
  let x;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % n;
}

export function newToken(bytes = 18) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// 輸入驗證與清理
// ---------------------------------------------------------------------------

const AVATARS = ['fox', 'cat', 'owl', 'bear', 'rabbit', 'frog', 'panda', 'whale', 'deer', 'koala', 'tiger', 'otter'];

export function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  // 移除控制字元與 HTML 角括號（前端也一律以 textContent 呈現）
  return s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function cleanNickname(s) {
  const n = cleanText(s, 12);
  if (!n) throw err('invalid-argument', '請輸入 1～12 個字的暱稱');
  return n;
}
const cleanAvatar = (a) => (AVATARS.includes(a) ? a : AVATARS[randInt(AVATARS.length)]);
function cleanRoomId(id) {
  if (typeof id !== 'string' || !/^\d{6}$/.test(id)) throw err('invalid-argument', '房間代碼必須是 6 位數字');
  return id;
}

export const DEFAULT_SETTINGS = { maxPlayers: 4, mode: 'standard', teamMode: false, turnTimeLimitSec: 0, soundEnabled: true, revealMs: E.DEFAULT_REVEAL_MS };

export function cleanSettings(input = {}, base = DEFAULT_SETTINGS) {
  const s = { ...base };
  if (input.maxPlayers != null) s.maxPlayers = Math.max(3, Math.min(6, Math.round(Number(input.maxPlayers)) || 4));
  if (input.mode != null) s.mode = input.mode === 'simple' ? 'simple' : 'standard';
  if (input.teamMode != null) s.teamMode = !!input.teamMode;
  if (input.turnTimeLimitSec != null) {
    const t = Math.round(Number(input.turnTimeLimitSec)) || 0;
    s.turnTimeLimitSec = t <= 0 ? 0 : Math.max(15, Math.min(300, t));
  }
  if (input.soundEnabled != null) s.soundEnabled = !!input.soundEnabled;
  if (input.revealMs != null) s.revealMs = E.snapRevealMs(input.revealMs);
  if (s.teamMode && s.maxPlayers !== 4 && s.maxPlayers !== 6) s.maxPlayers = s.maxPlayers < 5 ? 4 : 6;
  return s;
}

const LIMITS = {
  createRoom: { max: 5, windowMs: 10 * 60000 },
  joinRoom: { max: 30, windowMs: 10 * 60000 },
  joinMiss: { max: 12, windowMs: 10 * 60000 },
  claimSeat: { max: 10, windowMs: 10 * 60000 },
};

const seatedOrder = (players) => Object.values(players).sort((a, b) => a.seat - b.seat);

// ---- 電腦玩家
export const BOT_NAMES = ['吐司機器人A', '吐司機器人B', '吐司機器人C', '吐司機器人D', '吐司機器人E'];
const BOT_AVATARS = ['fox', 'cat', 'owl', 'bear', 'rabbit'];
export const isBotId = (id) => typeof id === 'string' && id.startsWith('bot_');
const humansOf = (players) => seatedOrder(players).filter((p) => !p.isBot);
/** 電腦每一步的思考時間（毫秒）：讓真人看得清楚翻牌過程 */
const botThinkMs = (state) => (state.turn?.revealed?.length ? 900 : 1300);
const botRand = () => randInt(1e9) / 1e9;
function newBotSeat(players, level) {
  const list = Object.values(players);
  const usedNames = new Set(list.map((p) => p.nickname));
  const usedSeats = new Set(list.map((p) => p.seat));
  let seat = 0;
  while (usedSeats.has(seat)) seat++;
  const i = Math.max(0, BOT_NAMES.findIndex((n) => !usedNames.has(n)));
  const uid = `bot_${newToken(6)}`;
  return { uid, nickname: BOT_NAMES[i], avatar: BOT_AVATARS[i % BOT_AVATARS.length], seat, ready: true, isBot: true, level: cleanLevel(level), joinedAt: Date.now() };
}

function blockingPlayers(state) {
  if (state.status === 'playing') return [state.turn.playerId];
  if (state.status === 'swap' && state.swap) {
    return state.players.filter((p) => state.swap.eligibleTeams.includes(p.teamId) && !(p.id in state.swap.choices)).map((p) => p.id);
  }
  return [];
}

/**
 * 建立後端。
 * @param {object} db rtdb.js 的介面
 * @param {{ retentionDays:number, hostGraceMs:number, rateLimitIp:boolean }} config
 */
export function createBackend(db, config) {
  const CONFIG = { voteTtlMs: 2 * 60000, maxManualSaves: 5, ...config };

  // ---- 速率限制（以 uid 與 IP 雜湊雙重計數）
  async function rateLimit(keys, kind, { peek = false } = {}) {
    const { max, windowMs } = LIMITS[kind];
    const now = Date.now();
    for (const key of keys) {
      let blocked = false;
      await db.transaction(`rateLimits/${key}/${kind}`, (cur) => {
        blocked = false;
        const c = cur && now - cur.start < windowMs ? cur : { start: now, count: 0 };
        if (c.count >= max) {
          blocked = true;
          return undefined;
        }
        if (peek) return undefined;
        return { start: c.start, count: c.count + 1 };
      });
      if (blocked) throw err('resource-exhausted', '操作太頻繁，請稍後再試');
    }
  }
  async function limiterKeys(ctx) {
    const keys = [`u_${ctx.uid}`];
    if (ctx.ip && CONFIG.rateLimitIp) {
      // 不存原始 IP：加上伺服器秘密鹽與當天日期再雜湊（每天自動換一次，且每天清除）
      const day = new Date().toISOString().slice(0, 10);
      keys.push(`ip_${(await sha256(`${CONFIG.ipSalt || ''}|${day}|${ctx.ip}`)).slice(0, 24)}`);
    }
    return keys;
  }

  // ---- 讀取工具
  async function getRoom(roomId) {
    const room = await db.get(`rooms/${roomId}`);
    if (!room || room.expiresAt < Date.now()) throw err('not-found', '找不到這個房間，請確認房間代碼');
    return room;
  }
  const getPlayers = async (roomId) => (await db.get(`players/${roomId}`)) || {};
  const getPresence = async (roomId) => (await db.get(`presence/${roomId}`)) || {};
  async function requireMember(roomId, uid) {
    const [room, players] = await Promise.all([getRoom(roomId), getPlayers(roomId)]);
    if (!players[uid]) throw err('permission-denied', '你不是這個房間的成員');
    await touchRoom(roomId, room);
    return { room, players };
  }
  /** 有人在玩就延長保存期限：最後活動後 N 天（預設 7 天）沒人玩才刪除。每間房一天最多寫一次。 */
  async function touchRoom(roomId, room) {
    const now = Date.now();
    const target = now + CONFIG.retentionDays * DAY;
    if (target - room.expiresAt < DAY) return;
    await db.update({ [`rooms/${roomId}/expiresAt`]: target, [`rooms/${roomId}/lastActiveAt`]: now });
    room.expiresAt = target;
  }
  async function requireHost(roomId, uid) {
    const c = await requireMember(roomId, uid);
    if (c.room.hostId !== uid) throw err('permission-denied', '只有房主可以執行這個操作');
    return c;
  }
  async function loadState(roomId) {
    const v = await db.get(`serverGameState/${roomId}`);
    return v ? JSON.parse(v.data) : null;
  }

  // ---- 遊戲狀態：原子交易 + 依版本發佈
  async function commitState(roomId, mutate) {
    let out = null;
    let failure = null;
    const res = await db.transaction(`serverGameState/${roomId}`, (cur) => {
      out = null;
      failure = null;
      if (cur == null) {
        failure = err('failed-precondition', '目前沒有進行中的遊戲');
        return undefined;
      }
      try {
        const prev = JSON.parse(cur.data);
        // 電腦玩家的記憶（只來自公開狀態）；存檔恢復後若遺失就重新開始記
        const mems = cur.botMem ? JSON.parse(cur.botMem) : {};
        for (const p of prev.players) if (isBotId(p.id) && !mems[p.id]) mems[p.id] = createBotMemory();
        const r = mutate(prev, mems);
        if (!r || r.state === prev) {
          out = r || { state: prev };
          return undefined; // 不變更（例如重複請求）
        }
        out = r;
        const rec = { v: r.state.version, gameId: r.state.gameId, data: JSON.stringify(r.state), savedAt: Date.now() };
        if (Object.keys(mems).length) {
          const pub = E.toPublicState(r.state);
          for (const m of Object.values(mems)) observe(m, pub);
          rec.botMem = JSON.stringify(mems);
        }
        return rec;
      } catch (e) {
        failure = e;
        return undefined;
      }
    });
    if (failure) throw toApiError(failure);
    if (!out) throw err('aborted', '伺服器忙碌中，請再試一次');
    if (res.committed && out.state) await publish(roomId, out.state);
    return out;
  }

  async function publish(roomId, state) {
    const pub = E.toPublicState(state);
    const pubVal = { v: state.version, gameId: state.gameId, status: state.status, data: JSON.stringify(pub) };
    const hands = Object.fromEntries(state.players.map((p) => [p.id, { v: state.version, gameId: state.gameId, data: JSON.stringify(E.toPrivateHand(state, p.id)) }]));
    // 只寫入版本較新的資料，避免網路延遲造成舊狀態覆蓋新狀態
    const newer = (cur) => !cur || cur.gameId !== state.gameId || cur.v < state.version;
    await Promise.all([
      db.transaction(`publicGameState/${roomId}`, (cur) => (newer(cur) ? pubVal : undefined)),
      db.transaction(`privateHands/${roomId}`, (cur) => {
        const any = cur && Object.values(cur)[0];
        return newer(any) ? hands : undefined;
      }),
      db.set(`gameSaves/${roomId}/autosave`, { kind: 'auto', gameId: state.gameId, version: state.version, savedAt: Date.now(), data: JSON.stringify(state) }),
    ]);
  }

  const clearGame = (roomId) => db.update({ [`serverGameState/${roomId}`]: null, [`publicGameState/${roomId}`]: null, [`privateHands/${roomId}`]: null });

  async function dealNewGame(roomId, room, players) {
    const order = seatedOrder(players);
    const s = room.settings;
    const gameId = `${roomId}-${Date.now().toString(36)}-${newToken(3)}`;
    const state = E.createGame({
      gameId,
      players: order.map((p) => ({ id: p.uid })),
      mode: s.mode,
      teamMode: s.teamMode,
      settings: { revealMs: s.revealMs, turnTimeLimitSec: s.turnTimeLimitSec },
      randInt,
      now: Date.now(),
    });
    const integrity = E.verifyIntegrity(state);
    if (integrity) throw err('internal', integrity);
    await clearGame(roomId);
    // 上一局的操作紀錄已無用途，開新局時刪掉以節省資料庫空間
    await db.set(`gameActions/${roomId}`, null);
    const rec = { v: state.version, gameId, data: JSON.stringify(state), savedAt: Date.now() };
    const bots = order.filter((p) => p.isBot);
    if (bots.length) {
      const pub = E.toPublicState(state);
      rec.botMem = JSON.stringify(Object.fromEntries(bots.map((p) => { const m = createBotMemory(); observe(m, pub); return [p.uid, m]; })));
    }
    await db.set(`serverGameState/${roomId}`, rec);
    await db.update({ [`rooms/${roomId}/status`]: 'playing', [`rooms/${roomId}/gameId`]: gameId, [`rooms/${roomId}/vote`]: null, [`rooms/${roomId}/startedAt`]: Date.now() });
    await publish(roomId, state);
    await logAction(roomId, gameId, { type: 'start', by: room.hostId, players: order.map((p) => p.uid) });
    return gameId;
  }

  /** 成功出牌後：寫入操作紀錄；遊戲結束就更新房間與結果 */
  async function afterMove(roomId, out, events, entry) {
    const jobs = [logAction(roomId, out.state.gameId, entry)];
    if (out.state.status === 'finished') {
      jobs.push(
        db.update({
          [`rooms/${roomId}/status`]: 'finished',
          [`gameResults/${roomId}/${out.state.gameId}`]: { ...out.state.winner, mode: out.state.mode, teamMode: out.state.teamMode, trios: out.state.trios, finishedAt: Date.now() },
        }),
      );
    }
    await Promise.all(jobs);
    return { version: out.state.version, events: events.map((e) => e.type) };
  }

  const logAction = (roomId, gameId, entry) => db.push(`gameActions/${roomId}/${gameId}`, { ...entry, at: Date.now() });

  async function addPlayer(roomId, uid, nickname, avatar, seat, ready) {
    const seatToken = newToken();
    await db.update({
      [`players/${roomId}/${uid}`]: { uid, nickname, avatar, seat, ready, joinedAt: Date.now() },
      [`serverSecrets/${roomId}/${uid}`]: { tokenHash: await sha256(seatToken), at: Date.now() },
    });
    return seatToken;
  }

  async function maybeFinishVote(roomId) {
    const v = await db.get(`rooms/${roomId}/vote`);
    if (!v) return { executed: false };
    const req = Object.keys(v.required);
    const votes = v.votes || {};
    if (req.some((pid) => votes[pid] === false)) {
      await db.set(`rooms/${roomId}/vote`, null);
      return { executed: false, rejected: true };
    }
    if (req.every((pid) => votes[pid] === true)) {
      // 交易確保只執行一次
      const r = await db.transaction(`rooms/${roomId}/vote`, (cur) => (cur && cur.id === v.id ? null : undefined));
      if (r.committed) {
        await executeProposal(roomId, v.kind);
        return { executed: true };
      }
    }
    return { executed: false, pending: true, voteId: v.id };
  }

  async function executeProposal(roomId, kind) {
    const room = await getRoom(roomId);
    const players = await getPlayers(roomId);
    if (kind === 'restart') return { gameId: await dealNewGame(roomId, room, players) };
    const updates = {};
    for (const [pid, p] of Object.entries(players)) if (!p.isBot) updates[`players/${roomId}/${pid}/ready`] = false;
    updates[`rooms/${roomId}/status`] = 'lobby';
    updates[`rooms/${roomId}/gameId`] = null;
    updates[`rooms/${roomId}/vote`] = null;
    if (kind === 'reset') {
      updates[`rooms/${roomId}/settings`] = { ...DEFAULT_SETTINGS, maxPlayers: Math.max(DEFAULT_SETTINGS.maxPlayers, Object.keys(players).length) };
      updates[`gameSaves/${roomId}`] = null;
    }
    await clearGame(roomId);
    await db.update(updates);
    return {};
  }

  // -------------------------------------------------------------------------
  // 操作處理器：ctx = { uid, ip }，d = 前端送來的資料
  // -------------------------------------------------------------------------
  const handlers = {
    async createRoom(ctx, d) {
      const uid = ctx.uid;
      await rateLimit(await limiterKeys(ctx), 'createRoom');
      const nickname = cleanNickname(d.nickname);
      const settings = cleanSettings(d.settings || {});
      const roomName = cleanText(d.roomName, 20) || `${nickname} 的房間`;
      const now = Date.now();
      for (let attempt = 0; attempt < 20; attempt++) {
        const roomId = String(100000 + randInt(900000));
        const room = { roomId, name: roomName, hostId: uid, createdAt: now, expiresAt: now + CONFIG.retentionDays * DAY, status: 'lobby', settings };
        // 交易確保房間代碼不重複（過期房間可回收）
        const res = await db.transaction(`rooms/${roomId}`, (cur) => (cur && cur.expiresAt > now ? undefined : room));
        if (!res.committed) continue;
        await db.update({
          [`players/${roomId}`]: null,
          [`presence/${roomId}`]: null,
          [`serverSecrets/${roomId}`]: null,
          [`gameSaves/${roomId}`]: null,
          [`gameResults/${roomId}`]: null,
          [`serverGameState/${roomId}`]: null,
          [`publicGameState/${roomId}`]: null,
          [`privateHands/${roomId}`]: null,
        });
        const seatToken = await addPlayer(roomId, uid, nickname, cleanAvatar(d.avatar), 0, true);
        const wanted = Array.isArray(d.bots) ? d.bots.slice(0, Math.min(5, settings.maxPlayers - 1)) : [];
        if (wanted.length) {
          const list = { [uid]: { nickname, seat: 0 } };
          const updates = {};
          for (const b of wanted) {
            const bot = newBotSeat(list, b?.level);
            list[bot.uid] = bot;
            updates[`players/${roomId}/${bot.uid}`] = bot;
          }
          await db.update(updates);
        }
        return { roomId, seatToken };
      }
      throw err('unavailable', '暫時無法建立房間，請稍後再試');
    },

    async joinRoom(ctx, d) {
      const uid = ctx.uid;
      const keys = await limiterKeys(ctx);
      await rateLimit(keys, 'joinRoom');
      await rateLimit(keys, 'joinMiss', { peek: true });
      const roomId = cleanRoomId(d.roomId);
      let room;
      try {
        room = await getRoom(roomId);
      } catch (e) {
        await rateLimit(keys, 'joinMiss'); // 記錄猜錯代碼次數，防止暴力猜測
        throw e;
      }
      const nickname = cleanNickname(d.nickname);
      const avatar = cleanAvatar(d.avatar);
      const players = await getPlayers(roomId);
      if (players[uid]) {
        // 已在房間：重新加入（不重複建立席位）
        await db.update({ [`players/${roomId}/${uid}/nickname`]: nickname, [`players/${roomId}/${uid}/avatar`]: avatar });
        return { roomId, rejoined: true };
      }
      if (room.status !== 'lobby') throw err('failed-precondition', '遊戲進行中，無法加入。若你原本就在這局，請使用「座位恢復」');
      // 用交易保留座位，避免同時加入超過人數上限
      let full = false;
      let already = false;
      const res = await db.transaction(`players/${roomId}`, (cur) => {
        full = false;
        already = false;
        const list = { ...(cur || {}) };
        if (list[uid]) {
          already = true;
          return undefined;
        }
        if (Object.keys(list).length >= room.settings.maxPlayers) {
          full = true;
          return undefined;
        }
        const used = new Set(Object.values(list).map((p) => p.seat));
        let seat = 0;
        while (used.has(seat)) seat++;
        list[uid] = { uid, nickname, avatar, seat, ready: false, joinedAt: Date.now() };
        return list;
      });
      if (!res.committed) {
        if (already) return { roomId, rejoined: true };
        if (full) throw err('resource-exhausted', '房間已滿');
      }
      const seatToken = newToken();
      await db.set(`serverSecrets/${roomId}/${uid}`, { tokenHash: await sha256(seatToken), at: Date.now() });
      return { roomId, seatToken };
    },

    async leaveRoom(ctx, d) {
      const uid = ctx.uid;
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireMember(roomId, uid);
      if (room.status === 'playing') {
        // 遊戲中離開：保留座位（視為離線），不公開手牌
        await db.set(`presence/${roomId}/${uid}`, { online: false, lastChanged: Date.now() });
        await handlers.syncPresence(ctx, { roomId });
        return { left: false, keptSeat: true };
      }
      const updates = { [`players/${roomId}/${uid}`]: null, [`presence/${roomId}/${uid}`]: null, [`serverSecrets/${roomId}/${uid}`]: null };
      const rest = humansOf(players).filter((p) => p.uid !== uid);
      if (!rest.length) {
        for (const n of ['rooms', 'players', 'presence', 'serverSecrets', 'gameSaves', 'serverGameState', 'publicGameState', 'privateHands']) updates[`${n}/${roomId}`] = null;
        delete updates[`players/${roomId}/${uid}`];
        delete updates[`presence/${roomId}/${uid}`];
        delete updates[`serverSecrets/${roomId}/${uid}`];
      } else if (room.hostId === uid) {
        updates[`rooms/${roomId}/hostId`] = rest[0].uid;
      }
      await db.update(updates);
      return { left: true };
    },

    async setReady(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room } = await requireMember(roomId, ctx.uid);
      if (room.status !== 'lobby') throw err('failed-precondition', '遊戲已開始');
      await db.set(`players/${roomId}/${ctx.uid}/ready`, !!d.ready);
      return { ok: true };
    },

    async updateSettings(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireHost(roomId, ctx.uid);
      if (room.status !== 'lobby') throw err('failed-precondition', '請先返回大廳再修改設定');
      const settings = cleanSettings(d.settings || {}, room.settings);
      if (Object.keys(players).length > settings.maxPlayers) throw err('failed-precondition', '目前人數超過新的人數上限');
      const updates = { [`rooms/${roomId}/settings`]: settings };
      if (d.roomName != null) updates[`rooms/${roomId}/name`] = cleanText(d.roomName, 20) || room.name;
      await db.update(updates);
      return { settings };
    },

    /** 房主隨時可改翻牌結果展示時間（遊戲中也可以，從下一次翻牌生效） */
    async setRevealMs(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room } = await requireHost(roomId, ctx.uid);
      const revealMs = E.snapRevealMs(d.revealMs);
      await db.update({ [`rooms/${roomId}/settings/revealMs`]: revealMs });
      if (room.status === 'playing' && (await loadState(roomId))) await commitState(roomId, (s) => ({ state: E.setRevealMs(s, revealMs, { now: Date.now() }) }));
      return { revealMs };
    },

    async startGame(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireHost(roomId, ctx.uid);
      if (room.status === 'playing') throw err('failed-precondition', '遊戲已經開始');
      const list = Object.values(players);
      const n = list.length;
      if (n < 3) throw err('failed-precondition', '至少需要 3 位玩家');
      if (n > room.settings.maxPlayers) throw err('failed-precondition', '人數超過上限');
      if (room.settings.teamMode && n !== 4 && n !== 6) throw err('failed-precondition', '團隊模式需要剛好 4 或 6 位玩家');
      const notReady = list.filter((p) => p.uid !== room.hostId && !p.ready);
      if (notReady.length) throw err('failed-precondition', `還有玩家尚未準備：${notReady.map((p) => p.nickname).join('、')}`);
      return { gameId: await dealNewGame(roomId, room, players) };
    },

    async action(ctx, d) {
      const uid = ctx.uid;
      const roomId = cleanRoomId(d.roomId);
      const { room } = await requireMember(roomId, uid);
      if (room.status !== 'playing') throw err('failed-precondition', '遊戲尚未開始或已結束');
      if (typeof d.actionId !== 'string' || d.actionId.length < 8 || d.actionId.length > 64) throw err('invalid-argument', '缺少 actionId');
      if (!['revealTable', 'revealHand', 'swapChoice', 'timeout'].includes(d.actionType)) throw err('invalid-argument', '未知的操作');
      const action = {
        playerId: uid, // 身分一律取自驗證後的 uid，不信任前端送來的 playerId
        actionId: d.actionId,
        gameId: d.gameId,
        turnId: d.turnId || undefined,
        expectedVersion: Number.isInteger(d.expectedVersion) ? d.expectedVersion : undefined,
        actionType: d.actionType,
        slot: Number.isInteger(d.slot) ? d.slot : undefined,
        targetId: typeof d.targetId === 'string' ? d.targetId : undefined,
        which: d.which,
        cardId: typeof d.cardId === 'string' ? d.cardId : null,
      };
      if (!action.gameId || action.gameId !== room.gameId) throw err('aborted', '這是上一局的操作，已忽略', { engineCode: 'STALE_GAME' });
      if (action.actionType === 'swapChoice' || action.actionType === 'timeout') delete action.expectedVersion;
      let events = [];
      const out = await commitState(roomId, (s) => {
        const r = E.applyAction(s, action, { now: Date.now() });
        events = r.events;
        return r;
      });
      if (out.duplicate) return { duplicate: true, version: out.state.version };
      return afterMove(roomId, out, events, {
        by: uid,
        actionId: action.actionId,
        actionType: action.actionType,
        slot: action.slot ?? null,
        targetId: action.targetId ?? null,
        which: action.which ?? null,
        clientTs: Number(d.timestamp) || null,
        version: out.state.version,
        events: events.map((e) => e.type),
      });
    },

    /**
     * 讓輪到的電腦玩家出一步。任何成員都可以呼叫（通常由在線的第一位玩家負責），
     * 伺服器自己判斷「現在是不是電腦的回合、思考時間到了沒」；時間未到就回傳還要等多久。
     */
    async botStep(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireMember(roomId, ctx.uid);
      if (room.status !== 'playing') return { idle: true };
      let events = [];
      let waitMs = 0;
      let actor = null;
      const now = Date.now();
      const out = await commitState(roomId, (s, mems) => {
        events = [];
        waitMs = 0;
        actor = null;
        const levelOf = (pid) => cleanLevel(players[pid]?.level);
        if (s.status === 'swap' && s.swap) {
          const pending = s.players.filter((p) => isBotId(p.id) && s.swap.eligibleTeams.includes(p.teamId) && !(p.id in s.swap.choices));
          if (!pending.length) return { state: s };
          let st = s;
          const pub = E.toPublicState(st);
          for (const p of pending) {
            const cardId = chooseSwap({ pub, hand: E.toPrivateHand(st, p.id), me: p.id }, levelOf(p.id), botRand);
            const r = E.applyAction(st, { playerId: p.id, actionType: 'swapChoice', cardId }, { now });
            st = r.state;
            events.push(...r.events);
          }
          actor = pending.map((p) => p.id).join(',');
          return { state: st };
        }
        if (s.status !== 'playing' || !isBotId(s.turn?.playerId)) return { state: s };
        const due = Math.max(s.lockedUntil || 0, (s.updatedAt || 0) + botThinkMs(s));
        if (now < due) {
          waitMs = due - now;
          return { state: s };
        }
        const bot = s.turn.playerId;
        const pub = E.toPublicState(s);
        const move = chooseAction({ pub, hand: E.toPrivateHand(s, bot), me: bot }, mems[bot] || createBotMemory(), levelOf(bot), botRand);
        if (!move) return { state: s };
        actor = bot;
        const r = E.applyAction(s, { ...move, playerId: bot, actionId: `bot-${s.version}-${bot}`, turnId: s.turn.turnId, expectedVersion: s.version }, { now });
        events = r.events;
        return r;
      });
      if (!actor) return waitMs ? { waitMs } : { idle: true };
      return afterMove(roomId, out, events, { by: actor, actionType: 'bot', version: out.state.version, events: events.map((e) => e.type) });
    },

    /** 等待室：房主加入一隻電腦（人數滿了會自動把上限加 1，最多 6 人） */
    async addBot(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireHost(roomId, ctx.uid);
      if (room.status !== 'lobby') throw err('failed-precondition', '遊戲開始後不能加入電腦');
      const n = Object.keys(players).length;
      if (n >= 6) throw err('resource-exhausted', '房間最多 6 人');
      if (Object.values(players).filter((p) => p.isBot).length >= 5) throw err('resource-exhausted', '最多 5 隻電腦');
      const bot = newBotSeat(players, d.level);
      const updates = { [`players/${roomId}/${bot.uid}`]: bot };
      if (n + 1 > room.settings.maxPlayers) updates[`rooms/${roomId}/settings/maxPlayers`] = n + 1;
      await db.update(updates);
      return { botId: bot.uid };
    },

    async removeBot(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireHost(roomId, ctx.uid);
      if (room.status !== 'lobby') throw err('failed-precondition', '遊戲開始後不能移除電腦');
      if (!isBotId(d.botId) || !players[d.botId]?.isBot) throw err('invalid-argument', '找不到這隻電腦');
      await db.set(`players/${roomId}/${d.botId}`, null);
      return { ok: true };
    },

    async setBotLevel(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireHost(roomId, ctx.uid);
      if (room.status !== 'lobby') throw err('failed-precondition', '遊戲開始後不能更改電腦強度');
      if (!isBotId(d.botId) || !players[d.botId]?.isBot) throw err('invalid-argument', '找不到這隻電腦');
      const level = cleanLevel(d.level);
      await db.set(`players/${roomId}/${d.botId}/level`, level);
      return { level };
    },

    async pause(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      await requireHost(roomId, ctx.uid);
      await commitState(roomId, (s) => ({ state: E.pauseGame(s, { reason: 'host', by: ctx.uid, now: Date.now() }) }));
      return { ok: true };
    },

    async resume(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      await requireHost(roomId, ctx.uid);
      const presence = await getPresence(roomId);
      await commitState(roomId, (s) => {
        if (s.status !== 'paused') return { state: s };
        const blockers = blockingPlayers({ ...s, status: s.pause.prevStatus }).filter((pid) => !isBotId(pid) && !presence[pid]?.online);
        if (blockers.length) throw err('failed-precondition', '目前回合的玩家仍離線，請等待重新連線或發起結束本局');
        return { state: E.resumeGame(s, { now: Date.now() }) };
      });
      return { ok: true };
    },

    async saveGame(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      await requireHost(roomId, ctx.uid);
      const state = await loadState(roomId);
      if (!state) throw err('failed-precondition', '目前沒有進行中的遊戲');
      const saveId = `manual_${Date.now()}`;
      await db.set(`gameSaves/${roomId}/${saveId}`, { kind: 'manual', by: ctx.uid, gameId: state.gameId, version: state.version, savedAt: Date.now(), data: JSON.stringify(state) });
      // 只保留最近 N 筆手動存檔（shallow 查詢只取鍵名）
      const keys = Object.keys((await db.query(`gameSaves/${roomId}`, { shallow: 'true' })) || {});
      const manual = keys.filter((k) => k.startsWith('manual_')).sort();
      const drop = manual.slice(0, Math.max(0, manual.length - CONFIG.maxManualSaves));
      if (drop.length) await db.update(Object.fromEntries(drop.map((k) => [`gameSaves/${roomId}/${k}`, null])));
      return { saveId };
    },

    async listSaves(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      await requireHost(roomId, ctx.uid);
      const all = (await db.get(`gameSaves/${roomId}`)) || {};
      // 只回傳中繼資料，不回傳牌面
      return { saves: Object.entries(all).map(([id, s]) => ({ saveId: id, kind: s.kind, gameId: s.gameId, version: s.version, savedAt: s.savedAt })).sort((a, b) => b.savedAt - a.savedAt) };
    },

    async restoreSave(ctx, d) {
      const uid = ctx.uid;
      const roomId = cleanRoomId(d.roomId);
      const { players } = await requireHost(roomId, uid);
      if (typeof d.saveId !== 'string' || !/^(autosave|manual_\d+)$/.test(d.saveId)) throw err('invalid-argument', '無效的存檔');
      const save = await db.get(`gameSaves/${roomId}/${d.saveId}`);
      if (!save) throw err('not-found', '找不到存檔');
      const saved = JSON.parse(save.data);
      if (saved.players.some((p) => !players[p.id])) throw err('failed-precondition', '存檔中的部分玩家已不在房間，無法恢復');
      const current = await loadState(roomId);
      if (current && current.status === 'playing') throw err('failed-precondition', '請先暫停遊戲再恢復存檔');
      const now = Date.now();
      let restored = { ...saved, version: Math.max(saved.version, current?.version || 0) + 1, processedActions: [], lockedUntil: 0, updatedAt: now };
      if (restored.status !== 'finished') {
        restored.pause = null;
        if (restored.status === 'paused') restored.status = saved.pause?.prevStatus || 'playing';
        restored = E.pauseGame(restored, { reason: 'restored', by: uid, now });
      }
      await clearGame(roomId);
      await db.set(`serverGameState/${roomId}`, { v: restored.version, gameId: restored.gameId, data: JSON.stringify(restored), savedAt: now });
      await db.update({ [`rooms/${roomId}/status`]: restored.status === 'finished' ? 'finished' : 'playing', [`rooms/${roomId}/gameId`]: restored.gameId, [`rooms/${roomId}/vote`]: null });
      await publish(roomId, restored);
      await logAction(roomId, restored.gameId, { type: 'restore', by: uid, saveId: d.saveId });
      return { gameId: restored.gameId, version: restored.version };
    },

    /** 房主發起：restart（重新開局）、lobby（返回大廳）、reset（重設房間） */
    async propose(ctx, d) {
      const uid = ctx.uid;
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireHost(roomId, uid);
      if (!['restart', 'lobby', 'reset'].includes(d.kind)) throw err('invalid-argument', '未知的操作');
      const state = room.status === 'playing' ? await loadState(roomId) : null;
      if (!(state && state.status !== 'finished')) {
        await executeProposal(roomId, d.kind);
        return { executed: true };
      }
      // 遊戲進行中：需取得所有在席（在線）玩家同意
      const presence = await getPresence(roomId);
      const voters = Object.keys(players).filter((pid) => pid === uid || presence[pid]?.online);
      const vote = { id: newToken(6), kind: d.kind, by: uid, createdAt: Date.now(), expiresAt: Date.now() + CONFIG.voteTtlMs, required: Object.fromEntries(voters.map((v) => [v, true])), votes: { [uid]: true } };
      await db.set(`rooms/${roomId}/vote`, vote);
      return maybeFinishVote(roomId);
    },

    async vote(ctx, d) {
      const uid = ctx.uid;
      const roomId = cleanRoomId(d.roomId);
      await requireMember(roomId, uid);
      const res = await db.transaction(`rooms/${roomId}/vote`, (v) => {
        if (!v || v.id !== d.voteId || v.expiresAt < Date.now() || !v.required[uid]) return undefined;
        return { ...v, votes: { ...(v.votes || {}), [uid]: !!d.agree } };
      });
      if (!res.committed) throw err('failed-precondition', '投票已結束或你不需要投票');
      return maybeFinishVote(roomId);
    },

    /** 任一成員在察覺在線狀態變化時呼叫；由伺服器判斷是否暫停、恢復或移交房主 */
    async syncPresence(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { room, players } = await requireMember(roomId, ctx.uid);
      const presence = await getPresence(roomId);
      const now = Date.now();
      const online = (pid) => players[pid]?.isBot === true || presence[pid]?.online === true;
      const result = { paused: false, resumed: false, hostChanged: false };

      // 房主離線超過寬限時間 → 移交給在線玩家
      const host = room.hostId;
      const hp = presence[host];
      const hostOfflineFor = hp ? (hp.online ? 0 : now - (hp.lastChanged || 0)) : now - (players[host]?.joinedAt || now);
      if (!online(host) && hostOfflineFor > CONFIG.hostGraceMs) {
        const next = humansOf(players).find((p) => p.uid !== host && online(p.uid));
        if (next) {
          const r = await db.transaction(`rooms/${roomId}/hostId`, (cur) => (cur === host ? next.uid : undefined));
          if (r.committed) result.hostChanged = next.uid;
        }
      }

      if (room.status === 'playing') {
        const state = await loadState(roomId);
        if (state && (state.status === 'playing' || state.status === 'swap')) {
          const offline = blockingPlayers(state).filter((pid) => !online(pid));
          if (offline.length) {
            await commitState(roomId, (s) => (s.status === 'playing' || s.status === 'swap' ? { state: E.pauseGame(s, { reason: 'disconnect', by: offline[0], now }) } : { state: s }));
            result.paused = true;
          }
        } else if (state && state.status === 'paused' && state.pause?.reason === 'disconnect') {
          const stillOffline = blockingPlayers({ ...state, status: state.pause.prevStatus }).filter((pid) => !online(pid));
          if (!stillOffline.length) {
            await commitState(roomId, (s) => (s.status === 'paused' && s.pause?.reason === 'disconnect' ? { state: E.resumeGame(s, { now }) } : { state: s }));
            result.resumed = true;
          }
        }
      }
      return result;
    },

    async issueRecoveryCode(ctx, d) {
      const roomId = cleanRoomId(d.roomId);
      const { players } = await requireHost(roomId, ctx.uid);
      if (!players[d.targetUid] || d.targetUid === ctx.uid || players[d.targetUid].isBot) throw err('invalid-argument', '請選擇要恢復座位的玩家');
      // 防作弊：只能替「離線中」的玩家發恢復碼，房主不能藉此接管在線玩家的座位偷看手牌
      if ((await getPresence(roomId))[d.targetUid]?.online === true) throw err('failed-precondition', '這位玩家目前在線上，只能替離線的玩家發恢復碼');
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = '';
      for (let i = 0; i < 8; i++) code += alphabet[randInt(alphabet.length)];
      await db.set(`recoveryCodes/${roomId}/${await sha256(code)}`, { seatUid: d.targetUid, expiresAt: Date.now() + 10 * 60000 });
      return { code, expiresInSec: 600 };
    },

    /** 以座位權杖（本機保存）或房主發出的一次性恢復碼，把座位轉移到新的匿名身分 */
    async claimSeat(ctx, d) {
      const uid = ctx.uid;
      const roomId = cleanRoomId(d.roomId);
      await rateLimit(await limiterKeys(ctx), 'claimSeat');
      const room = await getRoom(roomId);
      const players = await getPlayers(roomId);
      let oldUid = null;
      if (typeof d.seatToken === 'string' && d.seatToken.length >= 16) {
        const secrets = (await db.get(`serverSecrets/${roomId}`)) || {};
        const h = await sha256(d.seatToken);
        oldUid = Object.keys(secrets).find((k) => secrets[k].tokenHash === h) || null;
      } else if (typeof d.code === 'string') {
        const h = await sha256(d.code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
        let entry = null;
        // 一次性：交易中讀取並刪除
        await db.transaction(`recoveryCodes/${roomId}/${h}`, (cur) => {
          entry = cur;
          return cur ? null : undefined;
        });
        if (entry && entry.expiresAt > Date.now()) oldUid = entry.seatUid;
        // 恢復碼只能接管離線中的座位（座位權杖是本人自己保存的，不受此限）
        if (oldUid && (await getPresence(roomId))[oldUid]?.online === true) throw err('failed-precondition', '這個座位的玩家目前在線上，無法用恢復碼接管');
      }
      if (!oldUid || !players[oldUid] || players[oldUid].isBot) throw err('permission-denied', '恢復碼無效或已過期');
      if (oldUid === uid) return { roomId, same: true };
      if (players[uid]) throw err('failed-precondition', '你目前的身分已經有座位');

      const seatToken = newToken();
      const updates = {
        [`players/${roomId}/${oldUid}`]: null,
        [`players/${roomId}/${uid}`]: { ...players[oldUid], uid },
        [`presence/${roomId}/${oldUid}`]: null,
        [`serverSecrets/${roomId}/${oldUid}`]: null,
        [`serverSecrets/${roomId}/${uid}`]: { tokenHash: await sha256(seatToken), at: Date.now() },
        [`privateHands/${roomId}/${oldUid}`]: null,
      };
      if (room.hostId === oldUid) updates[`rooms/${roomId}/hostId`] = uid;
      await db.update(updates);
      const state = await loadState(roomId);
      if (state && state.players.some((x) => x.id === oldUid)) {
        await commitState(roomId, (s) => ({ state: E.reassignPlayer(s, oldUid, uid, { now: Date.now() }) }));
      }
      return { roomId, seatToken, recovered: true };
    },

    async ping() {
      return { now: Date.now() };
    },
  };

  /** 每日清除過期房間與舊的速率限制紀錄 */
  async function cleanup() {
    const now = Date.now();
    // 一次最多清 200 間，最多跑 10 輪（避免單次執行太久）
    let removed = 0;
    for (let round = 0; round < 10; round++) {
      const expired = (await db.query('rooms', { orderBy: '"expiresAt"', endAt: String(now), limitToFirst: '200' })) || {};
      const ids = Object.keys(expired);
      if (!ids.length) break;
      const updates = {};
      for (const id of ids) {
        for (const node of ['rooms', 'players', 'presence', 'publicGameState', 'privateHands', 'serverGameState', 'gameActions', 'gameSaves', 'gameResults', 'serverSecrets', 'recoveryCodes']) updates[`${node}/${id}`] = null;
      }
      await db.update(updates);
      removed += ids.length;
      if (ids.length < 200) break;
    }
    const rl = (await db.get('rateLimits')) || {};
    const rlUpdates = {};
    for (const [k, kinds] of Object.entries(rl)) if (Object.values(kinds).every((x) => now - x.start > DAY)) rlUpdates[`rateLimits/${k}`] = null;
    await db.update(rlUpdates);
    return { rooms: removed };
  }

  async function handle(op, ctx, data) {
    if (typeof op !== 'string' || !Object.hasOwn(handlers, op)) throw err('invalid-argument', '未知的操作');
    try {
      return await handlers[op](ctx, data || {});
    } catch (e) {
      throw toApiError(e);
    }
  }

  return { handle, cleanup };
}

export function toApiError(e) {
  if (e instanceof ApiError) return e;
  if (e instanceof E.EngineError) {
    const code = ['STALE_VERSION', 'STALE_TURN', 'STALE_GAME', 'LOCKED'].includes(e.code) ? 'aborted' : 'failed-precondition';
    return err(code, e.message, { engineCode: e.code });
  }
  console.error(e);
  return err('internal', '伺服器發生錯誤');
}

export const HTTP_STATUS = {
  'invalid-argument': 400,
  'failed-precondition': 400,
  unauthenticated: 401,
  'permission-denied': 403,
  'not-found': 404,
  aborted: 409,
  'resource-exhausted': 429,
  internal: 500,
  unavailable: 503,
};
