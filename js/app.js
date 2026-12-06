/**
 * 主程式：畫面切換、多人連線流程、單機練習。
 */
import * as Store from './storage.js?v=f643e49e76';
import { installAudioUnlock, setSoundEnabled, play } from './audio.js?v=f643e49e76';
import { h, toast, modal, confirmDialog, createGameView, rulesContent, avatarOf } from './ui.js?v=f643e49e76';
import { renderHome, renderCreate, renderWaiting, renderOfflineSetup, settingsForm } from './room.js?v=f643e49e76';
import { connect, isConfigured, newActionId } from './multiplayer.js?v=f643e49e76';
import { getFirebaseSetup } from './firebase-config.js?v=f643e49e76';
import { createLocalGame } from './local-game.js?v=f643e49e76';
import { REVEAL_CHOICES, snapRevealMs } from './game-engine.js?v=f643e49e76';

const root = document.getElementById('app');
const app = {
  net: null,
  roomId: null,
  unwatch: null,
  stopPresence: null,
  snap: null,
  gameView: null,
  local: null,
  pending: false,
  syncTimer: null,
  heartbeat: null,
  lastPresence: '',
  timeoutCalled: '',
};

// ---------------------------------------------------------------------------
// 初始化
// ---------------------------------------------------------------------------

function applyPrefs() {
  const p = Store.getPrefs();
  setSoundEnabled(p.sound);
  document.documentElement.classList.toggle('reduce-motion', !!p.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function reducedMotion() {
  return document.documentElement.classList.contains('reduce-motion');
}

function init() {
  // 防點擊劫持：GitHub Pages 無法設定 X-Frame-Options，改由程式拒絕被其他網站嵌入
  if (window.top !== window.self) {
    root.replaceChildren(h('main', { class: 'page center' }, h('p', {}, '請直接開啟遊戲網址：'), h('a', { href: location.href, target: '_top', rel: 'noopener' }, location.href)));
    return;
  }
  applyPrefs();
  installAudioUnlock();
  window.addEventListener('online', () => toast('網路已恢復', 'ok'));
  window.addEventListener('offline', () => toast('網路中斷，恢復後會自動重新連線', 'warn', 4000));
  const roomParam = new URLSearchParams(location.search).get('room');
  const prefs = Store.getPrefs();
  // 重新整理頁面：若曾經在這個房間，直接恢復座位
  if (roomParam && /^\d{6}$/.test(roomParam) && prefs.nickname && Store.recentRooms().some((r) => r.roomId === roomParam) && isConfigured()) {
    continueRoom(Store.recentRooms().find((r) => r.roomId === roomParam));
  } else {
    showHome();
  }
}

function setUrlRoom(roomId) {
  const u = new URL(location.href);
  if (roomId) u.searchParams.set('room', roomId);
  else u.searchParams.delete('room');
  history.replaceState(null, '', u);
}

function inviteUrl(roomId) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', roomId);
  return u.toString();
}

// ---------------------------------------------------------------------------
// 首頁
// ---------------------------------------------------------------------------

function showHome() {
  teardown();
  const roomParam = new URLSearchParams(location.search).get('room');
  const setup = getFirebaseSetup();
  renderHome(root, {
    prefs: Store.getPrefs(),
    recent: Store.recentRooms(),
    roomParam: roomParam && /^\d{6}$/.test(roomParam) ? roomParam : '',
    configured: setup.configured,
    emulator: setup.useEmulator,
    standalone: !!setup.standalone,
    onPrefs: (p) => Store.setPrefs(p),
    onCreate: showCreate,
    onJoin: joinRoom,
    onContinue: continueRoom,
    onRecover: recoverWithCode,
    onOffline: showOfflineSetup,
    onRules: showRules,
    onSettings: () => showSettings(),
    onPrivacy: showPrivacy,
  });
  window.scrollTo(0, 0);
  document.querySelector('.app')?.scrollTo(0, 0);
}

function showPrivacy() {
  const li = (t) => h('li', {}, t);
  const body = h(
    'div',
    { class: 'rules privacy' },
    h('p', {}, '記憶烤吐司是免費、無廣告的小遊戲。我們只保存「讓遊戲能玩」所需要的最少資料。'),
    h('h3', {}, '我們會保存的資料'),
    h('ul', {}, li('你自己輸入的暱稱和選的頭像（只有同房間的玩家看得到）'), li('一組隨機的匿名玩家編號（不需要信箱、電話或任何帳號）'), li('房間設定與遊戲進度')),
    h('h3', {}, '保存多久'),
    h('ul', {}, li('房間最後一次有人玩之後滿 7 天，房間、玩家名單、遊戲進度與存檔都會自動刪除'), li('防濫用用的計數紀錄每天清除一次')),
    h('h3', {}, '我們不會做的事'),
    h('ul', {}, li('沒有廣告、沒有分析追蹤工具、不使用 Cookie'), li('不讀取你的位置、相機、麥克風、通訊錄或剪貼簿'), li('不保存你的 IP 位址：只在防止大量呼叫時，把 IP 加上秘密鹽與當天日期做成無法還原的雜湊，暫存後每天清除'), li('不販售、不分享任何資料給第三方')),
    h('h3', {}, '用到的外部服務'),
    h('ul', {}, li('Google Firebase：匿名登入與即時同步遊戲狀態'), li('Cloudflare Workers：判定遊戲規則的後端（防作弊）'), li('GitHub Pages：放置網頁')),
    h('h3', {}, '這台裝置上的資料'),
    h('p', {}, '暱稱、頭像、音效設定和「最近加入的房間」存在你的瀏覽器裡（LocalStorage），可以隨時清除。'),
  );
  modal('隱私與安全說明', body, [
    { label: '清除這台裝置的資料', value: 'clear', kind: 'ghost' },
    { label: '我知道了', value: true, kind: 'primary' },
  ]).then(async (v) => {
    if (v !== 'clear') return;
    if (!(await confirmDialog('清除本機資料', '會清除這台裝置上的暱稱、頭像、設定與最近房間紀錄（不影響正在進行的線上遊戲）。確定嗎？', '清除'))) return;
    Store.clearAll();
    toast('已清除這台裝置的資料', 'ok');
    showHome();
  });
  requestAnimationFrame(() => document.querySelector('.modal')?.scrollTo(0, 0));
  setTimeout(() => document.querySelector('.modal')?.scrollTo(0, 0), 60);
}

function showRules() {
  modal('遊戲規則', rulesContent(), [{ label: '我知道了', value: true, kind: 'primary' }]);
  // 視窗會把焦點放在「我知道了」而捲到最下面；說明書要從最上面開始看
  requestAnimationFrame(() => document.querySelector('.modal')?.scrollTo(0, 0));
  setTimeout(() => document.querySelector('.modal')?.scrollTo(0, 0), 60);
}

/**
 * 設定視窗。遊戲中會多一個「翻牌結果展示時間」：
 * reveal = { value, canEdit, onChange(ms) }（多人連線只有房主能改，其他人只看得到目前設定）
 */
function showSettings(reveal = null) {
  const p = Store.getPrefs();
  const sound = h('input', { type: 'checkbox', id: 'pref-sound', checked: p.sound });
  const motion = h('input', { type: 'checkbox', id: 'pref-motion', checked: p.reducedMotion });
  let revealSel = null;
  let revealField = null;
  if (reveal) {
    const cur = snapRevealMs(reveal.value);
    if (reveal.canEdit) {
      revealSel = h('select', { id: 'pref-reveal' }, REVEAL_CHOICES.map((v) => h('option', { value: v, selected: v === cur }, `${v / 1000} 秒`)));
      revealField = h('label', { class: 'field' }, h('span', {}, '翻牌結果展示時間'), revealSel, h('span', { class: 'small muted' }, '從下一次翻牌開始生效，所有玩家都會套用'));
    } else {
      // 非房主：看得到目前設定，但選單反灰不能改
      const locked = h('select', { id: 'pref-reveal', disabled: true, 'aria-describedby': 'reveal-note' }, REVEAL_CHOICES.map((v) => h('option', { value: v, selected: v === cur }, `${v / 1000} 秒`)));
      revealField = h('label', { class: 'field locked' }, h('span', {}, '翻牌結果展示時間', h('span', { class: 'lock-note', id: 'reveal-note' }, '（只有房主可以調整）')), locked);
    }
  }
  const body = h('div', { class: 'form' }, revealField, h('label', { class: 'check' }, sound, h('span', {}, '開啟音效')), h('label', { class: 'check' }, motion, h('span', {}, '減少動畫')), h('p', { class: 'small muted' }, 'iPhone 需先點一下畫面才會播放音效；請確認手機未開啟靜音模式。'));
  modal(reveal ? '遊戲設定' : '音效與動畫', body, [{ label: '完成', value: true, kind: 'primary' }]).then(() => {
    Store.setPrefs({ sound: sound.checked, reducedMotion: motion.checked });
    applyPrefs();
    if (sound.checked) play('click');
    if (revealSel) {
      const ms = Number(revealSel.value);
      if (ms !== snapRevealMs(reveal.value)) reveal.onChange(ms);
    }
  });
}

async function withNet(fn) {
  try {
    if (!app.net) {
      toast('連線中…', 'info', 1200);
      app.net = await connect();
    }
    return await fn(app.net);
  } catch (e) {
    toast(e.message || '連線失敗', 'error', 4000);
    return null;
  }
}

function showCreate() {
  renderCreate(root, {
    onBack: showHome,
    onSubmit: (v) =>
      withNet(async (net) => {
        const p = Store.getPrefs();
        const r = await net.call('createRoom', { nickname: p.nickname, avatar: p.avatar, roomName: v.roomName, settings: v.settings, bots: v.bots });
        Store.rememberRoom({ roomId: r.roomId, name: v.roomName, seatToken: r.seatToken });
        enterRoom(r.roomId);
      }),
  });
}

async function joinRoom(roomId) {
  await withNet(async (net) => {
    const p = Store.getPrefs();
    try {
      const r = await net.call('joinRoom', { roomId, nickname: p.nickname, avatar: p.avatar });
      Store.rememberRoom({ roomId, seatToken: r.seatToken });
      enterRoom(roomId);
    } catch (e) {
      const token = Store.seatTokenFor(roomId);
      if (/遊戲進行中/.test(e.message) && token) return claimWithToken(roomId, token);
      throw e;
    }
  });
}

/** 繼續上次遊戲：同一個匿名身分直接重新加入；身分遺失則用座位權杖取回 */
async function continueRoom(r) {
  await withNet(async (net) => {
    const p = Store.getPrefs();
    try {
      await net.call('joinRoom', { roomId: r.roomId, nickname: p.nickname, avatar: p.avatar });
      Store.rememberRoom({ roomId: r.roomId });
      enterRoom(r.roomId);
    } catch (e) {
      if (/遊戲進行中/.test(e.message) && r.seatToken) return claimWithToken(r.roomId, r.seatToken);
      if (/找不到/.test(e.message)) Store.forgetRoom(r.roomId);
      throw e;
    }
  });
}

async function claimWithToken(roomId, seatToken) {
  const r = await app.net.call('claimSeat', { roomId, seatToken });
  Store.rememberRoom({ roomId, seatToken: r.seatToken });
  toast('已取回你的座位', 'ok');
  enterRoom(roomId);
}

async function recoverWithCode() {
  const room = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, placeholder: '房間代碼', id: 'recover-room' });
  const code = h('input', { type: 'text', maxlength: 9, placeholder: '8 碼恢復碼', autocapitalize: 'characters', id: 'recover-code' });
  const ok = await modal('座位恢復', h('div', { class: 'form' }, h('p', { class: 'small' }, '如果你換了手機或清除了瀏覽器資料，請房主在「房主選單」產生一次性恢復碼給你。'), room, code), [{ label: '取消', value: false }, { label: '恢復座位', value: true, kind: 'primary' }], { dismissValue: false });
  if (!ok) return;
  await withNet(async (net) => {
    const r = await net.call('claimSeat', { roomId: room.value.trim(), code: code.value.trim() });
    Store.rememberRoom({ roomId: r.roomId, seatToken: r.seatToken });
    toast('已取回你的座位', 'ok');
    enterRoom(r.roomId);
  });
}

// ---------------------------------------------------------------------------
// 房間（多人）
// ---------------------------------------------------------------------------

function teardown() {
  app.unwatch?.();
  app.unwatch = null;
  app.stopPresence?.(false);
  app.stopPresence = null;
  app.gameView?.destroy();
  app.gameView = null;
  app.local?.destroy();
  app.local = null;
  clearTimeout(app.syncTimer);
  clearTimeout(app.botTimer);
  clearInterval(app.heartbeat);
  app.roomId = null;
  app.snap = null;
  app.lastPresence = '';
}

function enterRoom(roomId) {
  teardown();
  app.roomId = roomId;
  setUrlRoom(roomId);
  root.replaceChildren(h('main', { class: 'page center' }, h('div', { class: 'spinner', 'aria-label': '載入中' }), h('p', {}, `正在進入房間 ${roomId}…`)));
  const net = app.net;
  app.stopPresence = net.startPresence(roomId, () => scheduleSync(300));
  app.unwatch = net.watchRoom(roomId, (snap) => onSnapshot(roomId, snap));
  // 資料庫同時連線數有上限（免費方案 100 個），滿了會連不上：給玩家清楚的提示
  setTimeout(() => {
    if (app.roomId === roomId && !net.isConnected()) toast('目前連線人數較多或網路不穩，正在重新連線…', 'warn', 5000);
  }, 12000);
  // 有人離線時定期請伺服器檢查（暫停回合、房主移交）；只由一位玩家代表發送，節省伺服器額度
  app.heartbeat = setInterval(() => {
    const s = app.snap;
    if (!s?.players) return;
    const anyOffline = Object.values(s.players).some((p) => !p.isBot && !s.presence?.[p.uid]?.online);
    if (anyOffline && isSyncLeader(s)) scheduleSync(0);
    checkTimeout();
  }, 20000);
}

/** 在線玩家中座位最前面的那位負責代表全房間通知伺服器 */
function isSyncLeader(s) {
  const me = app.net.uid;
  const online = Object.values(s.players).filter((p) => p.uid === me || s.presence?.[p.uid]?.online).sort((a, b) => a.seat - b.seat);
  return online[0]?.uid === me;
}

function scheduleSync(ms = 800) {
  clearTimeout(app.syncTimer);
  const roomId = app.roomId;
  app.syncTimer = setTimeout(() => {
    if (roomId && app.roomId === roomId) app.net.call('syncPresence', { roomId }).catch(() => {});
  }, ms + Math.random() * 400);
}

function onSnapshot(roomId, snap) {
  if (app.roomId !== roomId) return;
  app.snap = snap;
  const me = app.net.uid;
  if (snap.room === undefined || snap.players === undefined) return; // 尚在載入
  if (snap.error && !snap.room) {
    toast('你已不在這個房間（可能座位已在其他裝置恢復）', 'warn', 4000);
    setUrlRoom(null);
    return showHome();
  }
  if (!snap.room || !snap.players?.[me]) {
    toast('房間已關閉或你已離開', 'info');
    setUrlRoom(null);
    return showHome();
  }
  // 在線狀態改變 → 通知伺服器檢查
  const pres = Object.values(snap.players).filter((p) => !p.isBot).map((p) => `${p.uid}:${snap.presence?.[p.uid]?.online ? 1 : 0}`).join('|');
  if (pres !== app.lastPresence) {
    if (app.lastPresence && isSyncLeader(snap)) scheduleSync();
    app.lastPresence = pres;
  }
  Store.rememberRoom({ roomId, name: snap.room.name });

  if (snap.room.status === 'lobby' || !snap.pub) {
    app.gameView?.destroy();
    app.gameView = null;
    if (snap.room.status !== 'lobby') {
      root.replaceChildren(h('main', { class: 'page center' }, h('div', { class: 'spinner' }), h('p', {}, '同步遊戲中…')));
      return;
    }
    return renderWaiting(root, { room: snap.room, players: snap.players, presence: snap.presence, me, inviteUrl: inviteUrl(roomId) }, waitingActions(roomId));
  }
  if (!app.gameView) {
    root.replaceChildren();
    app.gameView = createGameView(root, onlineGameActions(roomId));
  }
  app.gameView.render(onlineModel(snap));
  checkTimeout();
  scheduleBotStep();
}

/**
 * 電腦玩家的回合：請伺服器幫電腦出牌。伺服器會自己判斷時間到了沒，
 * 由在線的第一位玩家負責呼叫，其他人晚一點當備援（重複呼叫只會被忽略）。
 */
function scheduleBotStep(extraDelay = 0) {
  clearTimeout(app.botTimer);
  const s = app.snap;
  const pub = s?.pub;
  if (!pub || !s.players) return;
  const isBot = (pid) => !!s.players[pid]?.isBot;
  let botTurn = false;
  if (pub.status === 'playing' && isBot(pub.turn?.playerId)) botTurn = true;
  if (pub.status === 'swap' && pub.swap) botTurn = Object.entries(pub.swap.submitted || {}).some(([pid, done]) => !done && isBot(pid));
  if (!botTurn) return;
  const think = pub.turn?.revealed?.length ? 900 : 1300;
  const due = Math.max(pub.lockedUntil || 0, (pub.updatedAt || 0) + think);
  const wait = Math.max(0, due - app.net.serverNow()) + 60 + extraDelay + (isSyncLeader(s) ? 0 : 2500);
  const roomId = app.roomId;
  const version = pub.version;
  app.botTimer = setTimeout(async () => {
    if (app.roomId !== roomId || app.snap?.pub?.version !== version) return;
    try {
      const r = await app.net.call('botStep', { roomId });
      if (r?.waitMs && app.snap?.pub?.version === version) scheduleBotStep(Math.min(r.waitMs, 5000));
    } catch {
      if (app.snap?.pub?.version === version) scheduleBotStep(1500);
    }
  }, wait);
}

function peopleFrom(snap) {
  const out = {};
  for (const [pid, p] of Object.entries(snap.players || {})) out[pid] = { nickname: p.nickname, avatar: p.avatar, online: p.isBot ? true : !!snap.presence?.[pid]?.online, isHost: snap.room.hostId === pid, isBot: !!p.isBot, level: p.level };
  return out;
}

function onlineModel(snap) {
  const me = app.net.uid;
  return {
    kind: 'online',
    me,
    pub: snap.pub,
    hand: snap.hand && snap.hand.gameId === snap.pub.gameId ? snap.hand : null,
    people: peopleFrom(snap),
    roomLabel: `${snap.room.name || '房間'} · ${snap.room.roomId}`,
    isHost: snap.room.hostId === me,
    vote: snap.room.vote || null,
    reducedMotion: reducedMotion(),
    serverNow: app.net.serverNow,
  };
}

/** 回合逾時：任何在線玩家都可以請伺服器判定（伺服器會自行比對時間） */
function checkTimeout() {
  const pub = app.snap?.pub;
  if (!pub || pub.status !== 'playing' || !pub.turn?.deadline) return;
  if (app.net.serverNow() < pub.turn.deadline + 500) return;
  if (app.timeoutCalled === pub.turn.turnId) return;
  app.timeoutCalled = pub.turn.turnId;
  app.net.call('action', { roomId: app.roomId, gameId: pub.gameId, turnId: pub.turn.turnId, actionId: newActionId(), actionType: 'timeout', timestamp: Date.now() }).catch(() => {});
}

function waitingActions(roomId) {
  const call = (op, data = {}) => app.net.call(op, { roomId, ...data }).catch((e) => toast(e.message, 'error', 3500));
  return {
    onReady: (ready) => call('setReady', { ready }),
    onAddBot: () => call('addBot', { level: 'normal' }),
    onRemoveBot: (botId) => call('removeBot', { botId }),
    onBotLevel: (botId, level) => call('setBotLevel', { botId, level }),
    onStart: () => call('startGame'),
    onCopy: async () => {
      try {
        await navigator.clipboard.writeText(inviteUrl(roomId));
        toast('已複製邀請連結', 'ok');
      } catch {
        const input = document.querySelector('.invite-url');
        input?.select();
        toast('請長按連結手動複製', 'info');
      }
    },
    onShare: async () => {
      try {
        await navigator.share({ title: '記憶烤吐司', text: `一起來玩記憶烤吐司！房間代碼 ${roomId}`, url: inviteUrl(roomId) });
      } catch (e) {
        if (e?.name !== 'AbortError') toast('無法分享，已改用複製連結', 'info');
      }
    },
    onEditSettings: async () => {
      const room = app.snap.room;
      const form = settingsForm({ ...room.settings, roomName: room.name });
      const ok = await modal('房間設定', form.el, [{ label: '取消', value: false }, { label: '儲存', value: true, kind: 'primary' }], { dismissValue: false });
      if (ok) {
        const v = form.value();
        await call('updateSettings', { settings: v.settings, roomName: v.roomName });
      }
    },
    onLeave: () => leaveRoom(roomId),
  };
}

async function leaveRoom(roomId) {
  const playing = app.snap?.room?.status === 'playing';
  const ok = await confirmDialog('離開房間', playing ? '遊戲進行中離開會保留你的座位（視為離線），之後可以從首頁「繼續上次遊戲」回來。' : '確定要離開這個房間嗎？', '離開');
  if (!ok) return;
  const r = await app.net.call('leaveRoom', { roomId }).catch((e) => (toast(e.message, 'error'), null));
  if (r && r.left) Store.forgetRoom(roomId);
  teardown();
  setUrlRoom(null);
  showHome();
}

function onlineGameActions(roomId) {
  const call = (op, data = {}) => app.net.call(op, { roomId, ...data });
  const report = (e) => {
    // 過期／重複的請求屬於正常競態，靜默略過
    if (['STALE_VERSION', 'STALE_TURN', 'LOCKED'].includes(e.engineCode)) return;
    toast(e.message, 'error', 3500);
  };
  async function sendAction(extra) {
    if (app.pending) return; // 重複點擊防護
    const pub = app.snap?.pub;
    if (!pub) return;
    app.pending = true;
    document.body.classList.add('busy');
    play('click');
    const actionId = newActionId();
    const payload = { gameId: pub.gameId, turnId: pub.turn?.turnId, expectedVersion: pub.version, actionId, timestamp: Date.now(), ...extra };
    try {
      await call('action', payload);
    } catch (e) {
      // 網路錯誤時用同一個 actionId 重送一次（伺服器端冪等）
      if (/網路/.test(e.message)) {
        try {
          await call('action', payload);
        } catch (e2) {
          report(e2);
        }
      } else report(e);
    } finally {
      app.pending = false;
      document.body.classList.remove('busy');
    }
  }
  return {
    reveal: (move) => sendAction(move),
    swap: (cardId) => sendAction({ actionType: 'swapChoice', cardId: cardId ?? null, expectedVersion: undefined, turnId: undefined }),
    onVote: (agree) => call('vote', { voteId: app.snap.room.vote.id, agree }).catch(report),
    onWinAction: async (k) => {
      if (k === 'again') await call('propose', { kind: 'restart' }).catch(report);
      if (k === 'lobby') await call('propose', { kind: 'lobby' }).catch(report);
    },
    onMenu: (k) => onlineMenu(roomId, k, call, report),
  };
}

async function onlineMenu(roomId, k, call, report) {
  const status = app.snap?.pub?.status;
  if (k === 'rules') return showRules();
  if (k === 'settings') {
    const snap = app.snap;
    const value = snap?.pub?.settings?.revealMs ?? snap?.room?.settings?.revealMs;
    return showSettings({
      value,
      canEdit: snap?.room?.hostId === app.net.uid,
      onChange: (ms) => call('setRevealMs', { revealMs: ms }).then(() => toast(`翻牌展示時間改為 ${ms / 1000} 秒`, 'ok')).catch(report),
    });
  }
  if (k === 'leave') return leaveRoom(roomId);
  if (k === 'pause') return call('pause').catch(report);
  if (k === 'resume') return call('resume').catch(report);
  if (k === 'save') return call('saveGame').then(() => toast('已儲存到雲端', 'ok')).catch(report);
  if (k === 'endRound') {
    if (await confirmDialog('結束本局', '將結束本局並返回大廳。需要所有在線玩家同意。', '發起投票')) return call('propose', { kind: 'lobby' }).then(voteToast).catch(report);
    return;
  }
  if (k === 'host') {
    const choice = await modal(
      '房主選單',
      h('p', { class: 'small muted' }, status === 'finished' ? '本局已結束，以下操作會立即執行。' : '遊戲進行中，重新開局／返回大廳／重設房間需要所有在線玩家同意。'),
      [
        { label: '🔄 重新開局', value: 'restart' },
        { label: '🏠 返回大廳', value: 'lobby' },
        { label: '♻ 重設房間', value: 'reset' },
        { label: '📂 恢復存檔', value: 'restore' },
        { label: '🔑 座位恢復碼', value: 'code' },
        { label: '關閉', value: null, kind: 'ghost' },
      ],
    );
    if (!choice) return;
    if (['restart', 'lobby', 'reset'].includes(choice)) {
      const text = { restart: '保留玩家與設定，重新洗牌發牌（新的一局）。', lobby: '結束目前遊戲，回到等待室，可以修改人數與模式。', reset: '清除遊戲狀態與存檔，設定回到預設，保留房間代碼與玩家名單。' }[choice];
      const titles = { restart: '重新開局', lobby: '返回大廳', reset: '重設房間' };
      if (await confirmDialog(`確定要${titles[choice]}？`, text, '確定')) await call('propose', { kind: choice }).then(voteToast).catch(report);
    } else if (choice === 'restore') {
      const { saves } = await call('listSaves').catch((e) => (report(e), { saves: [] }));
      if (!saves.length) return toast('目前沒有存檔', 'info');
      const pick = await modal('恢復存檔', h('p', { class: 'small' }, '恢復後遊戲會先暫停，由房主按「繼續」開始。'), [...saves.map((s) => ({ label: `${s.kind === 'auto' ? '自動存檔' : '手動存檔'} · ${new Date(s.savedAt).toLocaleString('zh-TW')}`, value: s.saveId })), { label: '取消', value: null, kind: 'ghost' }]);
      if (!pick) return;
      if (!(await confirmDialog('恢復存檔', '目前進度會被存檔內容取代，確定嗎？', '恢復'))) return;
      if (status === 'playing' || status === 'swap') await call('pause').catch(() => {});
      await call('restoreSave', { saveId: pick }).then(() => toast('已恢復存檔', 'ok')).catch(report);
    } else if (choice === 'code') {
      // 只列出離線中的玩家（伺服器也會檢查，避免接管在線玩家的座位）
      const players = Object.values(app.snap.players).filter((p) => p.uid !== app.net.uid && app.snap.presence?.[p.uid]?.online !== true);
      if (!players.length) return toast('目前沒有離線的玩家，不需要恢復碼', 'info');
      const who = await modal('選擇要恢復座位的玩家', h('p', { class: 'small' }, '只能替離線中的玩家發恢復碼。恢復碼 10 分鐘內有效、只能使用一次，請私下告訴該玩家。'), [...players.map((p) => ({ label: `${avatarOf(p.avatar)} ${p.nickname}`, value: p.uid })), { label: '取消', value: null, kind: 'ghost' }]);
      if (!who) return;
      const r = await call('issueRecoveryCode', { targetUid: who }).catch((e) => (report(e), null));
      if (r) modal('座位恢復碼', h('div', {}, h('p', { class: 'recovery-code' }, r.code), h('p', { class: 'small muted' }, '對方在首頁選擇「使用房主給的座位恢復碼」，輸入房間代碼與這組恢復碼。')), [{ label: '完成', value: true, kind: 'primary' }]);
    }
  }
}

function voteToast(r) {
  if (r?.executed) toast('已執行', 'ok');
  else if (r?.rejected) toast('有玩家反對，已取消', 'warn');
  else if (r?.pending) toast('已發起投票，等待其他玩家同意', 'info');
}

// ---------------------------------------------------------------------------
// 單機練習
// ---------------------------------------------------------------------------

function showOfflineSetup() {
  teardown();
  setUrlRoom(null);
  renderOfflineSetup(root, { onBack: showHome, onStart: startOffline });
}

function startOffline(opts) {
  teardown();
  const p = Store.getPrefs();
  root.replaceChildren();
  const view = createGameView(root, {
    reveal: (m) => {
      play('click');
      app.local?.reveal(m);
    },
    swap: (c) => app.local?.swap(c),
    onVote: () => {},
    onWinAction: (k) => (k === 'again' ? app.local.restart() : showHome()),
    onMenu: async (k) => {
      if (k === 'rules') return showRules();
      if (k === 'settings') {
        return showSettings({
          value: app.local?.revealMs,
          canEdit: true,
          onChange: (ms) => {
            app.local?.setRevealMs(ms);
            toast(`翻牌展示時間改為 ${ms / 1000} 秒`, 'ok');
          },
        });
      }
      if (k === 'restart' && (await confirmDialog('重新開局', '重新洗牌開始新的一局？', '重新開局'))) return app.local.restart();
      if (k === 'leave' && (await confirmDialog('離開練習', '單機練習不會儲存進度，確定離開？', '離開'))) return showHome();
    },
  });
  app.gameView = view;
  app.local = createLocalGame({
    nickname: p.nickname || '我',
    avatar: p.avatar,
    ...opts,
    onUpdate: ({ pub, hand, people }) =>
      view.render({ kind: 'offline', me: 'me', pub, hand, people, roomLabel: '單機練習（離線）', isHost: false, vote: null, reducedMotion: reducedMotion(), serverNow: () => Date.now() }),
    onError: (e) => toast(e.message, 'warn'),
  });
}

init();
