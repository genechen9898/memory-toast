/**
 * 記憶烤吐司 — 共用遊戲規則引擎（純函式，無 DOM、無 Firebase 相依）
 *
 * 同一份檔案同時用於：
 *   - 後端 Cloud Functions（伺服器權威，functions/game-engine.js 由 scripts/sync-engine.mjs 複製）
 *   - 前端單機練習模式（js/local-game.js）
 *
 * 重要安全設計：
 *   - toPublicState() 只輸出「公開資訊」，絕不包含未公開卡牌的數字或可推導數字的 cardId。
 *   - toPrivateHand() 只輸出指定玩家自己的手牌。
 *   - 洗牌與 cardId 由呼叫端提供的 randInt（伺服器端使用 crypto.randomInt）決定。
 */

export const ENGINE_VERSION = 1;
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 6;
export const VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
export const COPIES_PER_VALUE = 3;
export const TOTAL_CARDS = VALUES.length * COPIES_PER_VALUE; // 36
export const DEFAULT_REVEAL_MS = 3000;
/** 翻牌結果展示時間可選的秒數（毫秒） */
export const REVEAL_CHOICES = Object.freeze([2000, 3000, 5000, 7000, 10000]);
/** 把任意數值對齊到最接近的可選展示時間 */
export function snapRevealMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return DEFAULT_REVEAL_MS;
  return REVEAL_CHOICES.reduce((best, c) => (Math.abs(c - n) < Math.abs(best - n) ? c : best), REVEAL_CHOICES[0]);
}
const MAX_PROCESSED_ACTIONS = 64;

/** 一般模式發牌表：每人手牌數與桌面牌數 */
export const DEAL_TABLE = Object.freeze({
  3: { hand: 9, table: 9 },
  4: { hand: 7, table: 8 },
  5: { hand: 6, table: 6 },
  6: { hand: 5, table: 6 },
});
/** 團隊模式：36 張全部發給玩家，不保留桌面牌 */
export const TEAM_DEAL_TABLE = Object.freeze({
  4: { hand: 9, table: 0 },
  6: { hand: 6, table: 0 },
});

/** 連鎖組合：a + b === 7 或 |a - b| === 7 */
export function isChain(a, b) {
  return a + b === 7 || Math.abs(a - b) === 7;
}
export const CHAIN_PAIRS = Object.freeze(
  (() => {
    const out = [];
    for (let a = 1; a <= 12; a++) for (let b = a + 1; b <= 12; b++) if (isChain(a, b)) out.push([a, b]);
    return out;
  })(),
);

export class EngineError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = 'EngineError';
  }
}

const ERR = {
  NOT_PLAYING: '目前不是可以翻牌的遊戲階段',
  NOT_YOUR_TURN: '還沒輪到你',
  LOCKED: '請等待翻牌結果展示完畢',
  STALE_VERSION: '遊戲狀態已更新，請重新操作',
  STALE_GAME: '這是上一局的操作，已忽略',
  STALE_TURN: '回合已經改變，請重新操作',
  BAD_SLOT: '這個桌面位置不能翻開',
  BAD_TARGET: '找不到指定的玩家',
  EMPTY_HAND: '該玩家沒有可以翻開的手牌',
  BAD_ACTION: '無效的操作',
  NOT_SWAP: '目前不是交換手牌階段',
  SWAP_NOT_ELIGIBLE: '你的隊伍這次沒有交換機會',
  SWAP_DONE: '你已經送出交換選擇',
  SWAP_BAD_CARD: '只能選擇自己手上的牌',
  NO_DEADLINE: '本回合尚未逾時',
};
function fail(code) {
  throw new EngineError(code, ERR[code] || code);
}

// ---------------------------------------------------------------------------
// 亂數工具
// ---------------------------------------------------------------------------

/** 可重現的亂數（測試與單機模式用）。伺服器端請改用 crypto.randomInt。 */
export function seededRandInt(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(r * n);
  };
}

export function shuffleInPlace(arr, randInt) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
function randomId(randInt, len) {
  let s = '';
  for (let i = 0; i < len; i++) s += ID_CHARS[randInt(ID_CHARS.length)];
  return s;
}

// ---------------------------------------------------------------------------
// 牌組與發牌
// ---------------------------------------------------------------------------

/** 建立 36 張牌。cardId 為隨機字串，無法由 id 推導數字。 */
export function createDeck(randInt) {
  const ids = new Set();
  const deck = [];
  for (const value of VALUES) {
    for (let c = 0; c < COPIES_PER_VALUE; c++) {
      let id;
      do id = 'k' + randomId(randInt, 8);
      while (ids.has(id));
      ids.add(id);
      deck.push({ cardId: id, value, ownerId: null, position: -1, status: 'hidden' });
    }
  }
  return deck;
}

export function getDealConfig(playerCount, teamMode) {
  const table = teamMode ? TEAM_DEAL_TABLE : DEAL_TABLE;
  const cfg = table[playerCount];
  if (!cfg) {
    throw new EngineError(
      'BAD_PLAYER_COUNT',
      teamMode ? '團隊模式需要 4 或 6 位玩家' : `玩家人數需為 ${MIN_PLAYERS}～${MAX_PLAYERS} 人`,
    );
  }
  return cfg;
}

function sortHand(state, pid) {
  const hand = state.hands[pid];
  hand.sort((x, y) => {
    const a = state.cards[x];
    const b = state.cards[y];
    return a.value - b.value || (a.cardId < b.cardId ? -1 : 1);
  });
  hand.forEach((cid, i) => {
    state.cards[cid].position = i;
  });
}

export function unitOf(state, playerId) {
  if (!state.teamMode) return playerId;
  const p = state.players.find((x) => x.id === playerId);
  return p ? p.teamId : null;
}

export function unitMembers(state, unitId) {
  if (!state.teamMode) return [unitId];
  return state.players.filter((p) => p.teamId === unitId).map((p) => p.id);
}

/**
 * 建立新的一局。
 * @param {object} opts
 * @param {string} opts.gameId
 * @param {{id:string}[]} opts.players 依座位順序排列
 * @param {'simple'|'standard'} opts.mode
 * @param {boolean} opts.teamMode
 * @param {{revealMs?:number, turnTimeLimitSec?:number}} opts.settings
 * @param {(n:number)=>number} opts.randInt
 * @param {number} opts.now
 */
export function createGame({ gameId, players, mode = 'standard', teamMode = false, settings = {}, randInt, now = Date.now() }) {
  if (!randInt) throw new Error('randInt is required');
  if (!['simple', 'standard'].includes(mode)) throw new EngineError('BAD_MODE', '未知的遊戲模式');
  const n = players.length;
  const cfg = getDealConfig(n, teamMode);
  const deck = shuffleInPlace(createDeck(randInt), randInt);

  const half = n / 2;
  const state = {
    engineVersion: ENGINE_VERSION,
    gameId,
    version: 1,
    mode,
    teamMode: !!teamMode,
    settings: {
      revealMs: clampInt(settings.revealMs ?? DEFAULT_REVEAL_MS, 500, 10000),
      turnTimeLimitSec: settings.turnTimeLimitSec ? clampInt(settings.turnTimeLimitSec, 10, 600) : 0,
    },
    // 團隊模式：座位 i 與 i + n/2 為隊友（座位相對）
    players: players.map((p, i) => ({
      id: p.id,
      seat: i,
      teamId: teamMode ? `T${(i % half) + 1}` : null,
    })),
    cards: {},
    table: [],
    hands: {},
    turn: null,
    lastResult: null,
    lockedUntil: 0,
    trios: {},
    status: 'playing',
    swap: null,
    pause: null,
    winner: null,
    processedActions: [],
    createdAt: now,
    updatedAt: now,
  };

  let k = 0;
  for (const p of state.players) {
    state.hands[p.id] = [];
    for (let i = 0; i < cfg.hand; i++) {
      const card = deck[k++];
      card.ownerId = p.id;
      state.cards[card.cardId] = card;
      state.hands[p.id].push(card.cardId);
    }
    sortHand(state, p.id);
  }
  for (let slot = 0; slot < cfg.table; slot++) {
    const card = deck[k++];
    card.ownerId = 'table';
    card.position = slot;
    state.cards[card.cardId] = card;
    state.table.push(card.cardId);
  }
  if (k !== TOTAL_CARDS) throw new Error('deal mismatch');

  for (const p of state.players) {
    const u = unitOf(state, p.id);
    if (!state.trios[u]) state.trios[u] = [];
  }

  const first = randInt(n);
  state.turn = newTurn(state, first, 1, now);

  if (teamMode) {
    state.status = 'swap';
    state.swap = { kind: 'opening', eligibleTeams: uniqueTeams(state), choices: {} };
    state.turn.deadline = null;
  }
  return state;
}

function clampInt(v, lo, hi) {
  const x = Math.round(Number(v));
  if (!Number.isFinite(x)) return lo;
  return Math.max(lo, Math.min(hi, x));
}

function uniqueTeams(state) {
  return [...new Set(state.players.map((p) => p.teamId))];
}

function newTurn(state, playerIndex, number, now) {
  const p = state.players[playerIndex];
  const startAt = Math.max(now, state.lockedUntil || 0);
  return {
    number,
    turnId: `${state.gameId}:${number}`,
    playerIndex,
    playerId: p.id,
    revealed: [],
    startedAt: startAt,
    deadline: state.settings.turnTimeLimitSec ? startAt + state.settings.turnTimeLimitSec * 1000 : null,
  };
}

function advanceTurn(state, now) {
  const n = state.players.length;
  const next = (state.turn.playerIndex + 1) % n;
  state.turn = newTurn(state, next, state.turn.number + 1, now);
}

// ---------------------------------------------------------------------------
// 查詢
// ---------------------------------------------------------------------------

/** 取得某玩家目前「尚未在本回合翻開」的最小或最大手牌 cardId */
export function getHandExtreme(state, playerId, which) {
  const hand = state.hands[playerId];
  if (!hand) return null;
  const hidden = hand.filter((cid) => state.cards[cid].status === 'hidden');
  if (!hidden.length) return null;
  return which === 'min' ? hidden[0] : hidden[hidden.length - 1];
}

export function checkWin(trios, mode) {
  if (trios.includes(7)) return 'seven';
  if (mode === 'simple') return trios.length >= 3 ? 'three' : null;
  for (let i = 0; i < trios.length; i++)
    for (let j = i + 1; j < trios.length; j++) if (isChain(trios[i], trios[j])) return 'chain';
  return null;
}

export function currentPlayerId(state) {
  return state.turn ? state.turn.playerId : null;
}

// ---------------------------------------------------------------------------
// 動作
// ---------------------------------------------------------------------------

/**
 * 套用一個遊戲動作（不修改傳入的 state，回傳新 state）。
 * action: { playerId, actionId?, gameId?, turnId?, expectedVersion?, actionType, slot?, targetId?, which?, cardId? }
 * actionType: 'revealTable' | 'revealHand' | 'swapChoice' | 'timeout'
 * 回傳 { state, events, duplicate }
 */
export function applyAction(prevState, action, { now = Date.now() } = {}) {
  if (!action || typeof action !== 'object') fail('BAD_ACTION');
  if (action.actionId && prevState.processedActions.includes(action.actionId)) {
    return { state: prevState, events: [], duplicate: true };
  }
  if (action.gameId && action.gameId !== prevState.gameId) fail('STALE_GAME');
  if (action.expectedVersion != null && action.expectedVersion !== prevState.version) fail('STALE_VERSION');

  const state = cloneState(prevState);
  const events = [];
  switch (action.actionType) {
    case 'revealTable':
    case 'revealHand':
      doReveal(state, action, now, events);
      break;
    case 'swapChoice':
      doSwapChoice(state, action, now, events);
      break;
    case 'timeout':
      doTimeout(state, action, now, events);
      break;
    default:
      fail('BAD_ACTION');
  }
  if (action.actionId) {
    state.processedActions.push(action.actionId);
    if (state.processedActions.length > MAX_PROCESSED_ACTIONS) state.processedActions.splice(0, state.processedActions.length - MAX_PROCESSED_ACTIONS);
  }
  state.version += 1;
  state.updatedAt = now;
  return { state, events, duplicate: false };
}

function assertTurnAction(state, action, now) {
  if (state.status !== 'playing') fail('NOT_PLAYING');
  if (action.playerId !== state.turn.playerId) fail('NOT_YOUR_TURN');
  if (action.turnId && action.turnId !== state.turn.turnId) fail('STALE_TURN');
  if (now < (state.lockedUntil || 0)) fail('LOCKED');
}

function doReveal(state, action, now, events) {
  assertTurnAction(state, action, now);
  let cardId;
  let source;
  if (action.actionType === 'revealTable') {
    const slot = action.slot;
    if (!Number.isInteger(slot) || slot < 0 || slot >= state.table.length) fail('BAD_SLOT');
    cardId = state.table[slot];
    if (!cardId || state.cards[cardId].status !== 'hidden') fail('BAD_SLOT');
    source = { type: 'table', slot };
  } else {
    const targetId = action.targetId;
    if (!state.hands[targetId]) fail('BAD_TARGET');
    if (action.which !== 'min' && action.which !== 'max') fail('BAD_ACTION');
    cardId = getHandExtreme(state, targetId, action.which);
    if (!cardId) fail('EMPTY_HAND');
    source = { type: 'hand', playerId: targetId, which: action.which, index: state.cards[cardId].position };
  }

  // 新回合第一次翻牌時，清除上一回合的展示結果（避免永久保留歷史牌面）
  if (state.turn.revealed.length === 0) state.lastResult = null;

  const card = state.cards[cardId];
  card.status = 'revealed';
  const rev = { cardId, value: card.value, source };
  state.turn.revealed.push(rev);
  events.push({ type: 'reveal', playerId: action.playerId, ...rev });

  const revealed = state.turn.revealed;
  const firstValue = revealed[0].value;
  const mismatch = revealed.some((r) => r.value !== firstValue);
  const revealMs = state.settings.revealMs;

  if (mismatch) {
    for (const r of revealed) state.cards[r.cardId].status = 'hidden';
    state.lastResult = { type: 'fail', playerId: action.playerId, turnId: state.turn.turnId, revealed: revealed.map(stripCardId), until: now + revealMs };
    state.lockedUntil = now + revealMs;
    events.push({ type: 'fail', playerId: action.playerId });
    advanceTurn(state, now);
    return;
  }
  if (revealed.length < 3) return; // 繼續翻牌

  // 三張相同：成功
  const unit = unitOf(state, action.playerId);
  for (const r of revealed) {
    const c = state.cards[r.cardId];
    if (c.ownerId === 'table') {
      state.table[c.position] = null; // 保留空位，不重新排列
    } else {
      const hand = state.hands[c.ownerId];
      hand.splice(hand.indexOf(c.cardId), 1);
      sortHand(state, c.ownerId);
    }
    c.status = 'collected';
    c.ownerId = `trio:${unit}`;
    c.position = state.trios[unit].length;
  }
  state.trios[unit].push(firstValue);
  state.lastResult = { type: 'success', playerId: action.playerId, unitId: unit, value: firstValue, turnId: state.turn.turnId, revealed: revealed.map(stripCardId), until: now + revealMs };
  state.lockedUntil = now + revealMs;
  events.push({ type: 'trio', playerId: action.playerId, unitId: unit, value: firstValue });

  const reason = checkWin(state.trios[unit], state.mode);
  if (reason) {
    state.status = 'finished';
    state.winner = { unitId: unit, playerIds: unitMembers(state, unit), reason, trios: [...state.trios[unit]], at: now };
    state.turn.revealed = [];
    events.push({ type: 'win', ...state.winner });
    return;
  }
  advanceTurn(state, now);
  if (state.teamMode) {
    const others = uniqueTeams(state).filter((t) => t !== unit);
    state.status = 'swap';
    state.swap = { kind: 'bonus', eligibleTeams: others, choices: {}, triggeredBy: unit };
    state.turn.deadline = null;
    autoPassEmptyHands(state);
    maybeResolveSwap(state, now, events);
  }
}

function stripCardId(r) {
  return { value: r.value, source: r.source };
}

function doTimeout(state, action, now, events) {
  if (state.status !== 'playing') fail('NOT_PLAYING');
  if (action.turnId && action.turnId !== state.turn.turnId) fail('STALE_TURN');
  if (!state.turn.deadline || now < state.turn.deadline) fail('NO_DEADLINE');
  for (const r of state.turn.revealed) state.cards[r.cardId].status = 'hidden';
  const timedOut = state.turn.playerId;
  state.lastResult = { type: 'timeout', playerId: timedOut, turnId: state.turn.turnId, revealed: [], until: now + 1000 };
  state.lockedUntil = now + 1000;
  events.push({ type: 'timeout', playerId: timedOut });
  advanceTurn(state, now);
}

// ---------------------------------------------------------------------------
// 團隊模式：秘密同步交換
// ---------------------------------------------------------------------------

function swapParticipants(state) {
  if (!state.swap) return [];
  return state.players.filter((p) => state.swap.eligibleTeams.includes(p.teamId)).map((p) => p.id);
}

function autoPassEmptyHands(state) {
  for (const pid of swapParticipants(state)) {
    if (state.hands[pid].length === 0 && !(pid in state.swap.choices)) state.swap.choices[pid] = 'pass';
  }
}

function doSwapChoice(state, action, now, events) {
  if (state.status !== 'swap' || !state.swap) fail('NOT_SWAP');
  const pid = action.playerId;
  const me = state.players.find((p) => p.id === pid);
  if (!me || !state.swap.eligibleTeams.includes(me.teamId)) fail('SWAP_NOT_ELIGIBLE');
  if (pid in state.swap.choices) fail('SWAP_DONE');
  if (action.cardId == null || action.cardId === 'pass') {
    state.swap.choices[pid] = 'pass';
  } else {
    if (!state.hands[pid].includes(action.cardId)) fail('SWAP_BAD_CARD');
    state.swap.choices[pid] = action.cardId;
  }
  events.push({ type: 'swapSubmitted', playerId: pid });
  maybeResolveSwap(state, now, events);
}

function maybeResolveSwap(state, now, events) {
  const parts = swapParticipants(state);
  if (!parts.every((pid) => pid in state.swap.choices)) return;
  const swappedTeams = [];
  for (const team of state.swap.eligibleTeams) {
    const [a, b] = state.players.filter((p) => p.teamId === team).map((p) => p.id);
    const ca = state.swap.choices[a];
    const cb = state.swap.choices[b];
    if (ca && cb && ca !== 'pass' && cb !== 'pass') {
      moveCard(state, ca, a, b);
      moveCard(state, cb, b, a);
      sortHand(state, a);
      sortHand(state, b);
      swappedTeams.push(team);
    }
  }
  events.push({ type: 'swapResolved', kind: state.swap.kind, swappedTeams });
  state.lastSwap = { kind: state.swap.kind, swappedTeams, at: now };
  state.swap = null;
  state.status = 'playing';
  const startAt = Math.max(now, state.lockedUntil || 0);
  state.turn.startedAt = startAt;
  state.turn.deadline = state.settings.turnTimeLimitSec ? startAt + state.settings.turnTimeLimitSec * 1000 : null;
}

function moveCard(state, cardId, from, to) {
  const h = state.hands[from];
  h.splice(h.indexOf(cardId), 1);
  state.hands[to].push(cardId);
  state.cards[cardId].ownerId = to;
}

// ---------------------------------------------------------------------------
// 暫停 / 恢復 / 座位轉移
// ---------------------------------------------------------------------------

/** 遊戲中更改翻牌結果展示時間（從下一次翻牌開始生效） */
export function setRevealMs(prevState, ms, { now = Date.now() } = {}) {
  const v = snapRevealMs(ms);
  if (prevState.settings.revealMs === v) return prevState;
  const state = cloneState(prevState);
  state.settings = { ...state.settings, revealMs: v };
  state.version += 1;
  state.updatedAt = now;
  return state;
}

export function pauseGame(prevState, { reason = 'host', by = null, now = Date.now() } = {}) {
  if (prevState.status === 'finished' || prevState.status === 'paused') return prevState;
  const state = cloneState(prevState);
  state.pause = { reason, by, since: now, prevStatus: state.status };
  state.status = 'paused';
  state.version += 1;
  state.updatedAt = now;
  return state;
}

export function resumeGame(prevState, { now = Date.now() } = {}) {
  if (prevState.status !== 'paused') return prevState;
  const state = cloneState(prevState);
  const pausedFor = Math.max(0, now - state.pause.since);
  state.status = state.pause.prevStatus || 'playing';
  state.pause = null;
  if (state.lockedUntil) state.lockedUntil += pausedFor;
  if (state.turn && state.turn.deadline) state.turn.deadline += pausedFor;
  state.version += 1;
  state.updatedAt = now;
  return state;
}

/** 座位恢復：把 oldId 的所有資料轉移給 newId（匿名身分遺失時使用） */
export function reassignPlayer(prevState, oldId, newId, { now = Date.now() } = {}) {
  const state = cloneState(prevState);
  const p = state.players.find((x) => x.id === oldId);
  if (!p) throw new EngineError('BAD_TARGET', ERR.BAD_TARGET);
  p.id = newId;
  state.hands[newId] = state.hands[oldId];
  delete state.hands[oldId];
  for (const c of Object.values(state.cards)) if (c.ownerId === oldId) c.ownerId = newId;
  if (!state.teamMode && state.trios[oldId]) {
    state.trios[newId] = state.trios[oldId];
    delete state.trios[oldId];
    for (const c of Object.values(state.cards)) if (c.ownerId === `trio:${oldId}`) c.ownerId = `trio:${newId}`;
  }
  if (state.turn && state.turn.playerId === oldId) state.turn.playerId = newId;
  for (const r of state.turn ? state.turn.revealed : []) if (r.source.playerId === oldId) r.source.playerId = newId;
  if (state.swap && oldId in state.swap.choices) {
    state.swap.choices[newId] = state.swap.choices[oldId];
    delete state.swap.choices[oldId];
  }
  if (state.winner) state.winner.playerIds = state.winner.playerIds.map((x) => (x === oldId ? newId : x));
  state.version += 1;
  state.updatedAt = now;
  return state;
}

export function cloneState(s) {
  return typeof structuredClone === 'function' ? structuredClone(s) : JSON.parse(JSON.stringify(s));
}

// ---------------------------------------------------------------------------
// 視角輸出（公開 / 私人）
// ---------------------------------------------------------------------------

/** 公開遊戲狀態：所有人都能看到的資訊。不含任何未公開牌的數字或 cardId。 */
export function toPublicState(state) {
  const revealedNow = new Map(state.turn ? state.turn.revealed.map((r) => [r.cardId, r]) : []);
  const table = state.table.map((cid, slot) => {
    if (!cid) return { slot, state: 'empty' };
    const c = state.cards[cid];
    if (c.status === 'revealed') return { slot, state: 'revealed', value: c.value };
    return { slot, state: 'hidden' };
  });
  const hands = {};
  for (const p of state.players) {
    const h = state.hands[p.id];
    hands[p.id] = {
      count: h.length,
      hiddenCount: h.filter((cid) => state.cards[cid].status === 'hidden').length,
      revealed: h
        .map((cid, index) => ({ cid, index }))
        .filter(({ cid }) => state.cards[cid].status === 'revealed')
        .map(({ cid, index }) => ({ index, value: state.cards[cid].value, which: revealedNow.get(cid)?.source.which || null })),
    };
  }
  return {
    engineVersion: state.engineVersion,
    gameId: state.gameId,
    version: state.version,
    mode: state.mode,
    teamMode: state.teamMode,
    settings: state.settings,
    status: state.status,
    players: state.players.map((p) => ({ ...p })),
    table,
    hands,
    turn: state.turn
      ? {
          number: state.turn.number,
          turnId: state.turn.turnId,
          playerId: state.turn.playerId,
          deadline: state.turn.deadline,
          revealed: state.turn.revealed.map(stripCardId),
        }
      : null,
    lastResult: state.lastResult,
    lockedUntil: state.lockedUntil,
    trios: state.trios,
    swap: state.swap
      ? {
          kind: state.swap.kind,
          eligibleTeams: state.swap.eligibleTeams,
          submitted: Object.fromEntries(swapParticipants(state).map((pid) => [pid, pid in state.swap.choices])),
        }
      : null,
    lastSwap: state.lastSwap || null,
    pause: state.pause ? { reason: state.pause.reason, by: state.pause.by, since: state.pause.since } : null,
    winner: state.winner,
    updatedAt: state.updatedAt,
  };
}

/** 單一玩家的私人手牌 */
export function toPrivateHand(state, playerId) {
  const hand = state.hands[playerId] || [];
  return {
    gameId: state.gameId,
    version: state.version,
    playerId,
    cards: hand.map((cid, index) => {
      const c = state.cards[cid];
      return { cardId: cid, value: c.value, index, revealed: c.status === 'revealed' };
    }),
    swapChoice: state.swap && playerId in state.swap.choices ? state.swap.choices[playerId] : null,
  };
}

/** 檢查卡牌守恆（測試與伺服器自我檢查用） */
export function verifyIntegrity(state) {
  const all = Object.values(state.cards);
  if (all.length !== TOTAL_CARDS) return `卡牌數量錯誤：${all.length}`;
  const counts = {};
  for (const c of all) counts[c.value] = (counts[c.value] || 0) + 1;
  for (const v of VALUES) if (counts[v] !== COPIES_PER_VALUE) return `數字 ${v} 數量錯誤`;
  const seen = new Set();
  for (const cid of state.table) if (cid) seen.add(cid);
  for (const h of Object.values(state.hands)) for (const cid of h) {
    if (seen.has(cid)) return `卡牌重複：${cid}`;
    seen.add(cid);
  }
  const collected = all.filter((c) => c.status === 'collected').length;
  if (seen.size + collected !== TOTAL_CARDS) return '卡牌遺失';
  const trioCards = Object.values(state.trios).reduce((s, t) => s + t.length * 3, 0);
  if (trioCards !== collected) return '三明治數量與收集卡牌不符';
  return null;
}
