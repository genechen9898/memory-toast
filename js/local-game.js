/**
 * 單機練習模式控制器（完全離線，不使用 Firebase）。
 * 與多人模式共用同一個規則引擎；人類玩家與電腦玩家都只拿到自己的視角。
 */
import * as E from './game-engine.js?v=30288f7da9';
import { createBotMemory, observe, chooseAction, chooseSwap, cleanLevel } from './bot.js?v=30288f7da9';

const BOT_NAMES = ['小橘', '阿灰', '咕咕', '熊熊', '兔兔'];
const BOT_AVATARS = ['fox', 'cat', 'owl', 'bear', 'rabbit'];

function cryptoRandInt(n) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n;
  let x;
  do {
    crypto.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % n;
}

export function createLocalGame({ nickname, avatar, botCount = 3, mode = 'standard', teamMode = false, difficulty = 'normal', levels = null, revealMs = E.DEFAULT_REVEAL_MS, onUpdate, onError }) {
  const me = 'me';
  const ids = [me, ...Array.from({ length: botCount }, (_, i) => `bot${i + 1}`)];
  const people = { [me]: { nickname: nickname || '我', avatar, isHost: false } };
  // 每隻電腦各自的強度（沒指定就用 difficulty）
  const levelOf = Object.fromEntries(ids.slice(1).map((id, i) => [id, cleanLevel(levels?.[i] || difficulty)]));
  ids.slice(1).forEach((id, i) => (people[id] = { nickname: BOT_NAMES[i], avatar: BOT_AVATARS[i], isBot: true, level: levelOf[id] }));

  let state;
  let memories;
  let timer = null;
  let destroyed = false;
  let gameNo = 0;
  const rand = () => cryptoRandInt(1e9) / 1e9;

  function start() {
    gameNo++;
    state = E.createGame({
      gameId: `local-${Date.now().toString(36)}-${gameNo}`,
      players: ids.map((id) => ({ id })),
      mode,
      teamMode,
      settings: { revealMs },
      randInt: cryptoRandInt,
      now: Date.now(),
    });
    memories = Object.fromEntries(ids.slice(1).map((id) => [id, createBotMemory()]));
    emit();
  }

  function view() {
    return { pub: E.toPublicState(state), hand: E.toPrivateHand(state, me) };
  }

  function emit() {
    if (destroyed) return;
    const pub = E.toPublicState(state);
    for (const id of Object.keys(memories)) observe(memories[id], pub);
    onUpdate({ ...view(), people });
    scheduleBots();
  }

  function apply(action) {
    const r = E.applyAction(state, action, { now: Date.now() });
    state = r.state;
    emit();
  }

  function scheduleBots() {
    clearTimeout(timer);
    if (state.status === 'finished') return;
    const now = Date.now();
    const wait = Math.max(0, (state.lockedUntil || 0) - now);
    if (state.status === 'swap') {
      const pending = state.players.filter((p) => state.swap.eligibleTeams.includes(p.teamId) && !(p.id in state.swap.choices) && p.id !== me);
      if (!pending.length) return;
      timer = setTimeout(() => {
        const pub = E.toPublicState(state);
        const bot = pending[0].id;
        try {
          apply({ playerId: bot, actionType: 'swapChoice', cardId: chooseSwap({ pub, hand: E.toPrivateHand(state, bot), me: bot }, levelOf[bot], rand) });
        } catch (e) {
          onError?.(e);
        }
      }, 600);
      return;
    }
    if (state.status !== 'playing') return;
    const cur = state.turn.playerId;
    if (cur === me) return;
    const think = state.turn.revealed.length ? 900 : 1200;
    timer = setTimeout(() => {
      if (destroyed || state.turn.playerId !== cur || state.status !== 'playing') return;
      const pub = E.toPublicState(state);
      // 電腦玩家只拿到：公開狀態 + 自己的手牌 + 自己的記憶
      const move = chooseAction({ pub, hand: E.toPrivateHand(state, cur), me: cur }, memories[cur], levelOf[cur], rand);
      try {
        apply({ ...move, playerId: cur });
      } catch (e) {
        onError?.(e);
        scheduleBots();
      }
    }, wait + think);
  }

  start();

  return {
    me,
    people,
    get revealMs() {
      return state.settings.revealMs;
    },
    /** 遊戲中更改翻牌結果展示時間（下一局也沿用） */
    setRevealMs(ms) {
      revealMs = E.snapRevealMs(ms);
      state = E.setRevealMs(state, revealMs, { now: Date.now() });
      emit();
    },
    reveal(move) {
      try {
        apply({ ...move, playerId: me, actionId: crypto.randomUUID ? crypto.randomUUID() : String(Math.random()), expectedVersion: state.version });
      } catch (e) {
        onError?.(e);
      }
    },
    swap(cardId) {
      try {
        apply({ playerId: me, actionType: 'swapChoice', cardId });
      } catch (e) {
        onError?.(e);
      }
    },
    restart: start,
    destroy() {
      destroyed = true;
      clearTimeout(timer);
    },
  };
}
