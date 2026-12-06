/**
 * 畫面、卡牌插畫與動畫。
 * 安全：所有使用者輸入（暱稱、房間名稱）一律以 textContent 寫入，不使用 innerHTML。
 */
import { play } from './audio.js?v=bc87274e83';

// ---------------------------------------------------------------------------
// DOM 小工具
// ---------------------------------------------------------------------------

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      // CSS 自訂屬性（--c）必須用 setProperty 設定
      for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv);
    }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

export const AVATARS = {
  fox: '🦊', cat: '🐱', owl: '🦉', bear: '🐻', rabbit: '🐰', frog: '🐸',
  panda: '🐼', whale: '🐳', deer: '🦌', koala: '🐨', tiger: '🐯', otter: '🦦',
};
export const avatarOf = (a) => AVATARS[a] || '🙂';

// ---------------------------------------------------------------------------
// 原創卡牌插畫：每個數字一種顏色與幾何徽章
// ---------------------------------------------------------------------------

export const CARD_COLORS = {
  1: '#D9A69B', 2: '#D7B17A', 3: '#D9BD69', 4: '#A9C397', 5: '#8EBAAE', 6: '#9BB8CC',
  7: '#F2C95C', 8: '#B3A7D4', 9: '#C9A6B7', 10: '#D89AAA', 11: '#A5B6C4', 12: '#B99B7B',
};

// Q 版吐司：同一個輪廓（圓鼓雙肩＋圓底角），三層：深咖啡描邊 → 焦糖烤邊 → 內芯
const TOAST_PATH = 'M24 95H76Q88 95 88 83V45C95 41 97 32 94 24C88 9 71 4 50 4C29 4 12 9 6 24C3 32 5 41 12 45V83Q12 95 24 95Z';
const CRUMB_PATH = 'M27 87H73Q80 87 80 80V44Q80 40 83 38C88 35 89 30 87 26C83 16 69 12 50 12C31 12 17 16 13 26C11 30 12 35 17 38Q20 40 20 44V80Q20 87 27 87Z';

/**
 * 吐司插畫。kind：'back'（金黃內芯＋笑臉）、'face'（白色內芯，數字由 HTML 疊上）、'logo'
 */
export function toastArt(kind = 'back') {
  const face = kind === 'face';
  const crumbFill = face ? '#FFFDF6' : '#F9D98B';
  const parts = [
    // 底部厚度（立體感）
    s('path', { d: TOAST_PATH, transform: 'translate(0 3.5)', fill: '#B9752F', stroke: '#5C3413', 'stroke-width': 3, 'stroke-linejoin': 'round' }),
    s('path', { d: TOAST_PATH, fill: '#E3A24B', stroke: '#5C3413', 'stroke-width': 3, 'stroke-linejoin': 'round' }),
    // 烤邊亮面
    s('path', { d: 'M14 27C19 15 33 9 50 9', fill: 'none', stroke: '#F6C878', 'stroke-width': 3, 'stroke-linecap': 'round', opacity: '.9' }),
    s('path', { d: CRUMB_PATH, fill: crumbFill, stroke: face ? '#EDC36A' : '#E9B35A', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }),
    // 內芯柔光
    s('ellipse', { cx: 40, cy: 30, rx: 17, ry: 7, fill: '#FFFFFF', opacity: face ? '.55' : '.32' }),
  ];
  if (!face) {
    parts.push(
      s('g', { class: 'toast-face-detail' },
        s('ellipse', { cx: 38, cy: 55, rx: 3.3, ry: 4, fill: '#4A2A10' }),
        s('ellipse', { cx: 62, cy: 55, rx: 3.3, ry: 4, fill: '#4A2A10' }),
        s('circle', { cx: 39.2, cy: 53.4, r: 1.1, fill: '#FFF' }),
        s('circle', { cx: 63.2, cy: 53.4, r: 1.1, fill: '#FFF' }),
        s('ellipse', { cx: 29, cy: 62, rx: 5, ry: 3, fill: '#F49A86', opacity: '.75' }),
        s('ellipse', { cx: 71, cy: 62, rx: 5, ry: 3, fill: '#F49A86', opacity: '.75' }),
        s('path', { d: 'M45.5 60Q47.8 63.2 50 60.6Q52.2 63.2 54.5 60', fill: 'none', stroke: '#4A2A10', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        // 麵包屑
        s('circle', { cx: 70, cy: 75, r: 1.5, fill: '#D99A45' }),
        s('circle', { cx: 75, cy: 71, r: 1.1, fill: '#D99A45' }),
        s('circle', { cx: 73.5, cy: 79.5, r: 1, fill: '#D99A45' }),
      ),
    );
  }
  return s('svg', { viewBox: '0 0 100 100', class: `toast-art ${kind}`, 'aria-hidden': 'true', focusable: 'false' }, ...parts);
}

/** 卡牌正面：白色吐司內芯＋大數字 */
export function cardFace(value, extra = '') {
  return h(
    'div',
    { class: `card face v${value} ${extra}`, 'aria-label': `數字 ${value}` },
    toastArt('face'),
    h('span', { class: 'num' }, value),
  );
}

/** 卡牌背面：金黃吐司＋笑臉 */
/** 自己的手牌（還沒公開）：金黃色吐司背面，只有自己看得到數字 */
export function cardOwn(value, extra = '') {
  return h('div', { class: `card back own v${value} ${extra}`, 'aria-label': `數字 ${value}` }, toastArt('back'), h('span', { class: 'num' }, value));
}

export function cardBack(extra = '') {
  return h('div', { class: `card back ${extra}`, 'aria-label': '未公開的牌' }, toastArt('back'));
}

/** 可翻轉的卡牌容器（3D 翻牌） */
export function flipCard({ value = null, faceUp = false, animate = false, extra = '' }) {
  const wrap = h('div', { class: `flip ${faceUp ? 'up' : ''} ${animate ? 'anim' : ''} ${extra}` });
  const inner = h('div', { class: 'flip-inner' }, cardBack('flip-back'), value != null ? cardFace(value, 'flip-front') : h('div', { class: 'card flip-front blank' }));
  wrap.append(inner);
  return wrap;
}

// ---------------------------------------------------------------------------
// 提示、對話框、彩帶
// ---------------------------------------------------------------------------

export function toast(msg, kind = 'info', ms = 2600) {
  let box = document.getElementById('toasts');
  if (!box) {
    box = h('div', { id: 'toasts', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, msg);
  box.append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

/** 對話框：回傳按下的按鈕值 */
export function modal(title, body, buttons = [{ label: '確定', value: true, kind: 'primary' }], { dismissValue = null } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const close = (v) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close(dismissValue);
    };
    const dialog = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title),
      h('div', { class: 'modal-body' }, body),
      h('div', { class: 'modal-actions' }, buttons.map((b) => h('button', { class: `btn ${b.kind || ''}`, onclick: () => close(b.value) }, b.label))),
    );
    const overlay = h('div', { class: 'overlay', onclick: (e) => e.target === overlay && close(dismissValue) }, dialog);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    dialog.querySelector('button')?.focus();
  });
}

export function confirmDialog(title, text, okLabel = '確定') {
  return modal(title, h('p', {}, text), [
    { label: '取消', value: false },
    { label: okLabel, value: true, kind: 'primary' },
  ], { dismissValue: false });
}

export function confetti(reduced) {
  if (reduced) return;
  const colors = ['#F2C95C', '#C9A66B', '#7A5230', '#F7DC88'];
  const layer = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  for (let i = 0; i < 24; i++) {
    layer.append(
      h('i', {
        style: {
          left: `${Math.random() * 100}%`,
          background: colors[i % colors.length],
          animationDelay: `${Math.random() * 0.2}s`,
          animationDuration: `${0.9 + Math.random() * 0.45}s`,
          transform: `rotate(${Math.random() * 360}deg)`,
        },
      }),
    );
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 3200);
}

// ---------------------------------------------------------------------------
// 遊戲畫面
// ---------------------------------------------------------------------------

const REASON = { seven: '收集到數字 7 的三明治', three: '收集到三組三明治', chain: '收集到兩組連鎖三明治' };
const TEAM_COLORS = { T1: '#C9A66B', T2: '#D9A69B', T3: '#B99B7B' };

export function teamLabel(t) {
  return { T1: '綠隊', T2: '橘隊', T3: '紫隊' }[t] || t;
}

/**
 * 建立遊戲畫面渲染器。
 * model = { kind, me, pub, hand, people, roomLabel, isHost, vote, reducedMotion, serverNow() }
 * actions = { reveal(move), swap(cardId|null), onMenu(key), onVote(agree), onWinAction(key) }
 */
export function createGameView(root, actions) {
  let prev = null;
  let seen = new Set();
  let lastEventKey = '';
  let timer = null;

  function render(model) {
    const { pub, me } = model;
    if (!pub) return;
    const now = model.serverNow();
    clearTimeout(timer);

    // ---- 事件：音效與動畫（只在狀態推進時觸發一次）
    const evKey = `${pub.gameId}:${pub.version}`;
    const fresh = evKey !== lastEventKey;
    if (fresh) {
      if (prev && prev.gameId !== pub.gameId) seen = new Set();
      const curKeys = new Set(pub.turn ? pub.turn.revealed.map(srcKey) : []);
      const newReveals = pub.turn ? pub.turn.revealed.filter((r) => !seen.has(srcKey(r))) : [];
      if (newReveals.length) play('flip');
      if (pub.lastResult && (!prev || JSON.stringify(prev.lastResult) !== JSON.stringify(pub.lastResult))) {
        if (pub.lastResult.type === 'success') {
          if (pub.status !== 'finished') {
            play('success');
            confetti(model.reducedMotion);
          }
        } else if (pub.lastResult.type === 'fail') play('fail');
      }
      if (pub.status === 'finished' && prev && prev.status !== 'finished') {
        play('win');
        confetti(model.reducedMotion);
      }
      if (prev && pub.turn && prev.turn && prev.turn.playerId !== pub.turn.playerId && pub.turn.playerId === me && pub.status === 'playing') play('turn');
      seen = curKeys;
      lastEventKey = evKey;
    }
    const animateKeys = fresh && prev && prev.gameId === pub.gameId ? new Set(pub.turn ? pub.turn.revealed.filter((r) => !(prev.turn?.revealed || []).some((p) => srcKey(p) === srcKey(r))).map(srcKey) : []) : new Set();

    const showing = pub.lastResult && now < pub.lastResult.until ? pub.lastResult : null;
    const locked = now < (pub.lockedUntil || 0);
    const myTurn = pub.status === 'playing' && pub.turn?.playerId === me && !locked;
    const nameOf = (pid) => model.people[pid]?.nickname || '玩家';

    const view = h('div', { class: `game ${pub.teamMode ? 'team' : ''}` });

    // 1. 房間資訊
    view.append(
      h(
        'header',
        { class: 'g-top' },
        h('div', { class: 'g-room' }, h('strong', {}, model.roomLabel), h('span', { class: 'badge' }, pub.teamMode ? '團隊' : '個人'), h('span', { class: 'badge alt' }, pub.mode === 'simple' ? '簡易模式' : '標準模式')),
        h('button', { class: 'icon-btn', 'aria-label': '設定', onclick: () => actions.onMenu('settings') }, '⚙'),
      ),
    );

    // 投票
    if (model.vote && model.vote.expiresAt > now) view.append(renderVote(model, actions, nameOf));

    // 2. 其他玩家
    const others = pub.players.filter((p) => p.id !== me);
    const meP = pub.players.find((p) => p.id === me);
    view.append(
      h(
        'section',
        { class: `g-players n${others.length}`, 'aria-label': '其他玩家' },
        others.map((p) => renderOpponent(p, model, { myTurn, showing, animateKeys, nameOf, mateOfMe: meP && p.teamId && p.teamId === meP.teamId }, actions)),
      ),
    );

    // 3. 回合提示
    view.append(renderTurnBanner(model, { myTurn, locked, showing, nameOf, now }));

    // 4. 桌面：放在雙耳烤盤裡（烤盤底部接著本回合配對進度）
    const griddle = h('div', { class: 'g-griddle' });
    const pan = h('div', { class: 'griddle-pan' });
    griddle.append(h('span', { class: 'griddle-handle left', 'aria-hidden': 'true' }), pan, h('span', { class: 'griddle-handle right', 'aria-hidden': 'true' }));
    view.append(griddle);
    if (pub.table.length) {
      pan.append(
        h(
          'section',
          { class: `g-table cards-${pub.table.length}`, 'aria-label': '桌面卡牌' },
          pub.table.map((t) => {
            const showVal = showing && showing.revealed.find((r) => r.source.type === 'table' && r.source.slot === t.slot);
            if (t.state === 'empty' && !showVal) return h('div', { class: 'slot empty', 'aria-label': `空位 ${t.slot + 1}` });
            const faceUp = t.state === 'revealed' || !!showVal;
            const value = t.state === 'revealed' ? t.value : showVal ? showVal.value : null;
            const card = flipCard({ value, faceUp, animate: animateKeys.has(`t${t.slot}`) && !model.reducedMotion, extra: showVal ? showing.type : '' });
            const clickable = myTurn && t.state === 'hidden' && !showVal;
            return h(
              'button',
              {
                class: `slot ${clickable ? 'clickable' : ''}`,
                disabled: !clickable,
                'aria-label': faceUp ? `桌面第 ${t.slot + 1} 張：${value}` : `翻開桌面第 ${t.slot + 1} 張`,
                dataset: { slot: t.slot },
                onclick: () => actions.reveal({ actionType: 'revealTable', slot: t.slot }),
              },
              card,
            );
          }),
        ),
      );
    }

    // 5. 本回合配對進度
    pan.append(renderProgress(pub, showing, nameOf, me));

    // 6. 自己的手牌（手機版在標題列顯示自己的三明治）
    const myTrios = meP ? pub.trios[pub.teamMode ? meP.teamId : me] || [] : [];
    if (meP) view.append(renderMyHand(model, { myTurn, showing, animateKeys, myTrios }, actions));

    // 7. 已取得的三明治
    if (meP) {
      const mine = myTrios;
      view.append(
        h(
          'section',
          { class: 'g-trios', 'aria-label': '已取得的三明治' },
          h('h3', {}, pub.teamMode ? `${teamLabel(meP.teamId)}的三明治` : '我的三明治'),
          mine.length ? h('div', { class: 'trio-list' }, mine.map((v) => trioChip(v))) : h('p', { class: 'muted' }, '還沒有三明治'),
          h('p', { class: 'hint' }, pub.mode === 'simple' ? '目標：任三組，或數字 7 立即獲勝' : '目標：兩組連鎖（相加或相差 7），或數字 7 立即獲勝'),
        ),
      );
    }

    // 8. 功能選單
    view.append(renderMenu(model, actions));

    // 暫停覆蓋
    if (pub.status === 'paused') view.append(renderPause(model, actions, nameOf));
    // 勝利畫面
    if (pub.status === 'finished' && pub.winner) view.append(renderWin(model, actions, nameOf));

    root.replaceChildren(view);
    if (!document.body.classList.contains('in-game')) {
      // 先捲回最上面再鎖住畫面：iOS Chrome 捲動時收起的工具列才會展開，不會在下方留白
      window.scrollTo(0, 0);
      document.querySelector('.app')?.scrollTo(0, 0);
      syncAppHeight();
      document.body.classList.add('in-game');
    }
    prev = pub;

    // 展示時間結束後重新渲染（蓋回卡牌、解除鎖定）
    const nextAt = Math.min(...[showing?.until, locked ? pub.lockedUntil : null, pub.turn?.deadline && pub.status === 'playing' ? now + 1000 : null].filter(Boolean));
    if (Number.isFinite(nextAt)) timer = setTimeout(() => render(model), Math.max(50, nextAt - now + 30));
  }

  return {
    render,
    destroy: () => {
      clearTimeout(timer);
      document.body.classList.remove('in-game');
    },
  };
}

/**
 * 遊戲畫面高度 = 瀏覽器實際可見高度（innerHeight）。
 * iOS Chrome 收起工具列時不一定會更新 100dvh／fixed 的高度，所以用 JS 量，並在大小改變時更新。
 */
function syncAppHeight() {
  document.documentElement.style.setProperty('--app-h', window.innerHeight + 'px');
}
if (typeof window !== 'undefined') {
  syncAppHeight();
  window.addEventListener('resize', syncAppHeight);
  window.addEventListener('orientationchange', () => setTimeout(syncAppHeight, 300));
  window.visualViewport?.addEventListener('resize', syncAppHeight);
  lockPageBounce();
}

/**
 * 手機：擋住整個頁面的「橡皮筋」回彈。iOS Chrome 會把頁面回彈當成捲動而收起下方工具列，
 * 造成遊戲畫面下方留白。只有真的還能捲動的區塊（內容區、規則視窗…）在可捲的方向才放行。
 */
function lockPageBounce() {
  const mobile = window.matchMedia?.('(max-width: 719px)');
  let startY = 0;
  let startX = 0;
  const scroller = (el, dy) => {
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const st = getComputedStyle(el);
      if (!/(auto|scroll)/.test(st.overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
      if (dy > 0 && el.scrollTop > 0) return el; // 往下拉：上面還有內容
      if (dy < 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return el; // 往上推：下面還有內容
    }
    return null;
  };
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!mobile?.matches || e.touches.length !== 1 || !e.cancelable) return;
    const dy = e.touches[0].clientY - startY;
    const dx = e.touches[0].clientX - startX;
    if (Math.abs(dx) > Math.abs(dy)) {
      // 橫向滑動：只有能橫向捲動的元素（例如設定裡的清單）才放行
      for (let el = e.target; el && el !== document.body; el = el.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1) return;
      }
      e.preventDefault();
      return;
    }
    if (!scroller(e.target, dy)) e.preventDefault();
  }, { passive: false });
}

function srcKey(r) {
  return r.source.type === 'table' ? `t${r.source.slot}` : `h${r.source.playerId}:${r.source.index}`;
}

/**
 * 三明治插畫：上下兩片吐司夾生菜、火腿、起司，頂端插一支數字旗（數字由 HTML 疊上）。
 */
export function sandwichArt(value) {
  return s('svg', { viewBox: '0 0 100 100', class: 'sandwich-art', 'aria-hidden': 'true', focusable: 'false' },
    // 下片吐司
    s('rect', { x: 14, y: 72, width: 72, height: 14, rx: 6, fill: '#E3A24B', stroke: '#5C3413', 'stroke-width': 2.6 }),
    s('rect', { x: 19, y: 74.5, width: 62, height: 6, rx: 3, fill: '#F9D98B' }),
    // 起司（三角垂下）
    s('path', { d: 'M12 64H88L80 74L72 66L62 76L52 66L42 75L32 66L22 73Z', fill: '#FFD34E', stroke: '#C98A16', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }),
    // 火腿
    s('rect', { x: 11, y: 56, width: 78, height: 10, rx: 5, fill: '#F29A9A', stroke: '#B85A5A', 'stroke-width': 1.8 }),
    s('path', { d: 'M20 61H34M44 60H52M62 61H78', stroke: '#FFC4C4', 'stroke-width': 1.8, 'stroke-linecap': 'round' }),
    // 生菜（波浪）
    s('path', { d: 'M8 54Q14 46 20 53Q26 46 32 53Q38 46 44 53Q50 46 56 53Q62 46 68 53Q74 46 80 53Q86 46 92 54Q88 60 80 57Q74 61 68 57Q62 61 56 57Q50 61 44 57Q38 61 32 57Q26 61 20 57Q12 60 8 54Z', fill: '#7FC35A', stroke: '#3F7A2A', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }),
    // 上片吐司（圓頂）
    s('path', { d: 'M12 50Q8 36 20 30Q24 18 50 17Q76 18 80 30Q92 36 88 50Z', fill: '#E3A24B', stroke: '#5C3413', 'stroke-width': 2.6, 'stroke-linejoin': 'round' }),
    s('path', { d: 'M18 46Q15 37 24 33Q28 23 50 22Q72 23 76 33Q85 37 82 46Z', fill: '#F9D98B' }),
    s('ellipse', { cx: 38, cy: 29, rx: 9, ry: 3, fill: '#fff', opacity: '.45' }),
    // 笑臉
    s('ellipse', { cx: 40, cy: 37, rx: 2.4, ry: 3, fill: '#4A2A10' }),
    s('ellipse', { cx: 60, cy: 37, rx: 2.4, ry: 3, fill: '#4A2A10' }),
    s('ellipse', { cx: 32, cy: 42, rx: 3.6, ry: 2.1, fill: '#F49A86', opacity: '.75' }),
    s('ellipse', { cx: 68, cy: 42, rx: 3.6, ry: 2.1, fill: '#F49A86', opacity: '.75' }),
    s('path', { d: 'M46.5 41.5Q48.3 44 50 42Q51.7 44 53.5 41.5', fill: 'none', stroke: '#4A2A10', 'stroke-width': 1.6, 'stroke-linecap': 'round' }),
    // 數字旗（牙籤）
    s('line', { x1: 50, y1: 17, x2: 50, y2: 3, stroke: '#B07A3C', 'stroke-width': 2, 'stroke-linecap': 'round' }),
  );
}
function trioChip(v, size = 'big') {
  return h('div', { class: `sandwich ${size}`, 'aria-label': `數字 ${v} 三明治` }, sandwichArt(v), h('span', { class: 'sandwich-num' }, v));
}

const LEVEL_TEXT = { easy: '簡單', normal: '普通', hard: '強', expert: '超強' };

function renderOpponent(p, model, ctx, actions) {
  const { pub } = model;
  const person = model.people[p.id] || {};
  const hand = pub.hands[p.id];
  const unit = pub.teamMode ? p.teamId : p.id;
  const trios = pub.trios[unit] || [];
  const isTurn = pub.turn?.playerId === p.id && pub.status === 'playing';
  const usedThisTurn = new Set((pub.turn?.revealed || []).filter((r) => r.source.playerId === p.id).map((r) => r.source.index));
  const showMap = new Map();
  if (ctx.showing) for (const r of ctx.showing.revealed) if (r.source.type === 'hand' && r.source.playerId === p.id) showMap.set(r.source.index, r.value);

  const minis = [];
  for (let i = 0; i < hand.count; i++) {
    const rev = hand.revealed.find((x) => x.index === i);
    const shown = rev ? rev.value : showMap.get(i);
    minis.push(shown != null ? cardFace(shown, `mini ${rev ? 'live' : ctx.showing?.type || ''} ${ctx.animateKeys.has(`h${p.id}:${i}`) ? 'pop' : ''}`) : cardBack('mini'));
  }
  const canPick = ctx.myTurn && hand.hiddenCount > 0;
  // 本回合被翻開的牌：所有人都看得到是誰的哪一張
  const picked = (ctx.showing ? ctx.showing.revealed : pub.turn?.revealed || []).filter((r) => r.source.type === 'hand' && r.source.playerId === p.id);
  // 被點名的牌直接放進「最小／最大」框框裡；連續點名就並排好幾張小吐司
  const pickedVals = { min: [], max: [] };
  for (const r of picked) pickedVals[r.source.which === 'min' ? 'min' : 'max'].push(r.value);
  const name = person.nickname || '玩家';
  const pickBtn = (which) => {
    const label = which === 'min' ? '最小' : '最大';
    const vals = pickedVals[which];
    return h(
      'button',
      {
        class: `btn small ${vals.length ? 'has-picked' : ''}`,
        disabled: !canPick,
        'aria-label': `翻開 ${name} 的${label}牌${vals.length ? `（本回合已翻出 ${vals.join('、')}）` : ''}`,
        onclick: () => actions.reveal({ actionType: 'revealHand', targetId: p.id, which }),
      },
      vals.length ? h('span', { class: 'pick-toasts', 'aria-hidden': 'true' }, vals.map((v) => cardFace(v, 'pick-mini'))) : [label, h('span', { class: 'pk-s' }, '牌')],
    );
  };
  return h(
    'article',
    { class: `opp ${isTurn ? 'turn' : ''} ${picked.length ? 'picked' : ''} ${person.online === false ? 'offline' : ''}`, style: p.teamId ? { '--team': TEAM_COLORS[p.teamId] } : {}, dataset: { pid: p.id } },
    h(
      'div',
      { class: 'opp-head' },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, avatarOf(person.avatar)),
      h('span', { class: 'opp-name' }, person.nickname || '玩家'),
      person.isHost ? h('span', { class: 'crown', title: '房主', 'aria-label': '房主' }, '👑') : null,
      person.isBot ? h('span', { class: `tag bot lv-${person.level || 'normal'}` }, `電腦·${LEVEL_TEXT[person.level] || '普通'}`) : null,
      p.teamId ? h('span', { class: 'tag team', style: { background: TEAM_COLORS[p.teamId] } }, ctx.mateOfMe ? '隊友' : teamLabel(p.teamId)) : null,
      person.online != null ? h('span', { class: `dot ${person.online ? 'on' : 'off'}`, 'aria-label': person.online ? '在線' : '離線' }) : null,
      h('span', { class: 'opp-count', 'aria-hidden': 'true' }, toastArt('back'), `×${hand.count}`),
    ),
    h('div', { class: 'mini-hand', 'aria-label': `${hand.count} 張手牌` }, minis.length ? minis : h('span', { class: 'muted small' }, '沒有手牌')),
    h(
      'div',
      { class: 'opp-foot' },
      h('div', { class: 'opp-trios' }, trios.length ? trios.map((v) => trioChip(v, 'small')) : h('span', { class: 'muted small' }, `三明治 0`)),
      h(
        'div',
        { class: 'pick' },
        pickBtn('min'),
        pickBtn('max'),
      ),
    ),
    usedThisTurn.size ? null : null,
  );
}

/** 翻牌來源文字：「阿灰的最大牌」「我的最小牌」「桌面 3」 */
function sourceLabel(r, me, nameOf) {
  if (r.source.type === 'table') return `桌面第 ${r.source.slot + 1} 張`;
  const who = r.source.playerId === me ? '我' : nameOf(r.source.playerId);
  return `${who}的${r.source.which === 'min' ? '最小牌' : '最大牌'}`;
}

function renderTurnBanner(model, { myTurn, locked, showing, nameOf, now }) {
  const { pub, me } = model;
  let text;
  let cls = '';
  if (pub.status === 'swap') {
    const mine = pub.swap.submitted[me];
    text = pub.swap.kind === 'opening' ? '開局交換：選一張牌秘密交給隊友，或選擇不交換' : '對手取得三明治！你的隊伍獲得一次交換機會';
    if (mine === true) text = '已送出，等待其他玩家…';
    if (mine === undefined) text = '其他隊伍正在交換手牌…';
    cls = 'swap';
  } else if (pub.status === 'paused') {
    text = '遊戲暫停中';
    cls = 'paused';
  } else if (pub.status === 'finished') {
    text = '遊戲結束';
  } else if (showing) {
    text = showing.type === 'success' ? `🎉 ${nameOf(showing.playerId)} 配對成功！` : showing.type === 'timeout' ? `${nameOf(showing.playerId)} 回合逾時` : `${nameOf(showing.playerId)} 配對失敗，牌放回原位`;
    cls = showing.type;
  } else if (myTurn) {
    const rev = pub.turn.revealed;
    const n = rev.length;
    const last = rev[n - 1];
    const did = last ? `你翻開了 ${sourceLabel(last, me, nameOf)} ${last.value}，` : '';
    text = n === 0 ? '輪到你了！翻開第一張牌' : n === 1 ? `${did}再翻一張 ${rev[0].value}` : `${did}最後一張！找第三張 ${rev[0].value}`;
    cls = 'mine';
  } else if (pub.turn) {
    const rev = pub.turn.revealed;
    const last = rev[rev.length - 1];
    text = last ? `${nameOf(pub.turn.playerId)} 翻開了 ${sourceLabel(last, me, nameOf)}：${last.value}` : `輪到 ${nameOf(pub.turn.playerId)}`;
  }
  const deadline = pub.turn?.deadline && pub.status === 'playing' && !locked ? Math.max(0, Math.ceil((pub.turn.deadline - now) / 1000)) : null;
  return h('div', { class: `g-turn ${cls}`, role: 'status', 'aria-live': 'polite' }, h('span', {}, text), deadline != null ? h('span', { class: 'timer' }, `⏱ ${deadline}s`) : null);
}

function renderProgress(pub, showing, nameOf, me) {
  const list = showing ? showing.revealed : pub.turn?.revealed || [];
  const slots = [];
  for (let i = 0; i < 3; i++) {
    const r = list[i];
    slots.push(
      h(
        'div',
        { class: 'prog-slot' },
        r ? cardFace(r.value, `prog ${showing ? showing.type : ''}`) : h('div', { class: 'card prog placeholder' }, i + 1),
        h('span', { class: `prog-src ${r && r.source.type === 'hand' ? 'hand' : ''}` }, r ? sourceLabel(r, me, nameOf) : ' '),
      ),
    );
  }
  // 湊齊三張：三片吐司夾成三明治
  const made = showing?.type === 'success' && list.length === 3 ? h('div', { class: 'made-sandwich', role: 'status' }, trioChip(list[0].value), h('span', {}, `${nameOf(showing.playerId)} 做出了 ${list[0].value} 號三明治！`)) : null;
  return h('section', { class: `g-progress ${showing ? showing.type : ''}`, 'aria-label': '本回合配對進度' }, made || h('div', { class: 'prog-cards' }, slots));
}

function renderMyHand(model, { myTurn, showing, animateKeys, myTrios = [] }, actions) {
  const { pub, hand, me } = model;
  // 本回合被叫到的我的牌：往上跳，並標示是誰叫的（結果展示期間也保持）
  const calledBy = new Map();
  const actor = showing ? showing.playerId : pub.turn?.playerId;
  const actorName = actor === me ? null : model.people?.[actor]?.nickname || '玩家';
  for (const r of (showing ? showing.revealed : pub.turn?.revealed) || []) if (r.source.type === 'hand' && r.source.playerId === me) calledBy.set(r.source.index, actorName);
  const cards = hand?.cards || [];
  const hidden = cards.filter((c) => !c.revealed);
  const minId = hidden[0]?.cardId;
  const maxId = hidden[hidden.length - 1]?.cardId;
  const swapping = pub.status === 'swap' && pub.swap.submitted[me] === false;
  const isMyTurn = model.pub.status === 'playing' && model.pub.turn?.playerId === model.me;
  const section = h('section', { class: `g-hand ${swapping ? 'swapping' : ''} ${isMyTurn ? 'my-turn' : ''}`, 'aria-label': isMyTurn ? '我的手牌（輪到你）' : '我的手牌' });
  section.append(
    h(
      'div',
      { class: 'hand-head' },
      h('h3', {}, '我的手牌 ', h('span', { class: `muted small ${swapping ? 'swap-hint' : 'edge-hint'}` }, swapping ? '（點選要交給隊友的牌）' : '（只能翻開最小或最大的牌）')),
      h('div', { class: 'hand-trios', 'aria-label': '我的三明治' }, myTrios.length ? myTrios.map((v) => trioChip(v, 'small')) : h('span', { class: 'muted small' }, '🥪 0')),
    ),
  );
  const cols = cards.length <= 6 ? Math.max(cards.length, 1) : Math.ceil(cards.length / 2);
  const row = h('div', { class: 'hand-row', style: { '--cols': cols } });
  cards.forEach((c) => {
    const isEdge = c.cardId === minId || c.cardId === maxId;
    const which = c.cardId === minId ? 'min' : 'max';
    const clickable = swapping || (myTurn && isEdge && !c.revealed);
    const called = calledBy.has(c.index);
    const callTag = called ? (calledBy.get(c.index) ? `${calledBy.get(c.index)}叫了` : '你翻開') : null;
    const label = (swapping ? `把 ${c.value} 交給隊友` : c.revealed ? `${c.value}（已公開）` : isEdge ? `公開我的${which === 'min' ? '最小' : '最大'}牌 ${c.value}` : `${c.value}`) + (callTag ? `（${callTag}）` : '');
    row.append(
      h(
        'button',
        {
          class: `hand-card ${called ? 'called' : ''} ${c.revealed ? 'revealed' : ''} ${isEdge && !c.revealed ? 'edge' : ''} ${clickable ? 'clickable' : ''} ${animateKeys.has(`h${me}:${c.index}`) ? 'pop' : ''}`,
          disabled: !clickable,
          'aria-label': label,
          dataset: { value: c.value },
          onclick: () => (swapping ? actions.swap(c.cardId) : actions.reveal({ actionType: 'revealHand', targetId: me, which })),
        },
        called || c.revealed ? cardFace(c.value) : cardOwn(c.value),
        callTag ? h('span', { class: 'edge-tag called' }, callTag) : null,
        !callTag && isEdge && !c.revealed && !swapping ? h('span', { class: 'edge-tag' }, which === 'min' ? '最小' : '最大') : null,
        !callTag && c.revealed ? h('span', { class: 'edge-tag pub' }, '已公開') : null,
      ),
    );
  });
  if (!cards.length) row.append(h('p', { class: 'muted' }, '你已經沒有手牌，仍可以翻桌面或其他玩家的牌'));
  section.append(row);
  if (swapping) section.append(h('button', { class: 'btn ghost', onclick: () => actions.swap(null) }, '不交換'));
  return section;
}

function renderMenu(model, actions) {
  const items = [];
  if (model.kind === 'online' && model.isHost) {
    if (model.pub.status === 'paused') items.push(['resume', '▶ 繼續']);
    else if (model.pub.status !== 'finished') items.push(['pause', '⏸ 暫停']);
    items.push(['save', '💾 儲存']);
    items.push(['host', '🛠 房主選單']);
  }
  if (model.kind === 'offline') items.push(['restart', '🔄 重新開局']);
  items.push(['rules', '📖 規則']);
  items.push(['leave', model.kind === 'offline' ? '🏠 離開' : '🚪 離開']);
  return h(
    'nav',
    { class: `g-menu n${items.length}`, 'aria-label': '功能選單' },
    items.map(([k, label]) => {
      const [icon, ...rest] = label.split(' ');
      return h('button', { class: 'btn ghost tab', dataset: { menu: k }, 'aria-label': rest.join(' '), onclick: () => actions.onMenu(k) }, h('span', { class: 'tab-ic', 'aria-hidden': 'true' }, icon), h('span', { class: 'tab-lb' }, rest.join(' ')));
    }),
  );
}

function renderVote(model, actions, nameOf) {
  const v = model.vote;
  const kindText = { restart: '重新開局', lobby: '結束本局並返回大廳', reset: '重設房間' }[v.kind];
  const needMe = v.required?.[model.me] && v.votes?.[model.me] == null;
  const done = Object.keys(v.votes || {}).length;
  const total = Object.keys(v.required || {}).length;
  return h(
    'div',
    { class: 'vote', role: 'alert' },
    h('p', {}, `${nameOf(v.by)} 提議「${kindText}」（${done}/${total} 已回覆）`),
    needMe
      ? h('div', { class: 'row' }, h('button', { class: 'btn primary small', onclick: () => actions.onVote(true) }, '同意'), h('button', { class: 'btn small', onclick: () => actions.onVote(false) }, '反對'))
      : h('p', { class: 'small muted' }, '等待其他玩家回覆…'),
  );
}

function renderPause(model, actions, nameOf) {
  const p = model.pub.pause || {};
  const reason = p.reason === 'disconnect' ? `${nameOf(p.by)} 已離線，等待重新連線…` : p.reason === 'restored' ? '已恢復存檔，等待房主繼續' : '房主暫停了遊戲';
  return h(
    'div',
    { class: 'pause-card', role: 'status' },
    h('h3', {}, '⏸ 遊戲暫停'),
    h('p', {}, reason),
    model.isHost
      ? h(
          'div',
          { class: 'row' },
          h('button', { class: 'btn primary', onclick: () => actions.onMenu('resume') }, p.reason === 'disconnect' ? '繼續等待／嘗試繼續' : '繼續遊戲'),
          h('button', { class: 'btn', onclick: () => actions.onMenu('endRound') }, '發起結束本局'),
        )
      : h('p', { class: 'small muted' }, '等待房主操作'),
  );
}

function renderWin(model, actions, nameOf) {
  const { pub, me } = model;
  const w = pub.winner;
  const names = w.playerIds.map(nameOf).join('、');
  const iWon = w.playerIds.includes(me);
  return h(
    'div',
    { class: 'overlay win-overlay' },
    h(
      'div',
      { class: 'modal win', role: 'dialog', 'aria-modal': 'true', 'aria-label': '遊戲結束' },
      h('div', { class: 'win-burst', 'aria-hidden': 'true' }, '🏆'),
      h('h2', {}, iWon ? '恭喜你獲勝！' : `${names} 獲勝！`),
      h('p', {}, `${pub.teamMode ? teamLabel(w.unitId) + '（' + names + '）' : names}${REASON[w.reason] || ''}`),
      h('div', { class: 'trio-list center' }, w.trios.map((v) => trioChip(v))),
      h(
        'div',
        { class: 'modal-actions' },
        model.kind === 'offline' || model.isHost ? h('button', { class: 'btn primary', onclick: () => actions.onWinAction('again') }, '再玩一次') : h('p', { class: 'small muted' }, '等待房主開始下一局'),
        model.kind === 'offline' || model.isHost ? h('button', { class: 'btn', onclick: () => actions.onWinAction('lobby') }, model.kind === 'offline' ? '回到首頁' : '返回大廳') : null,
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// 規則說明
// ---------------------------------------------------------------------------

/**
 * 畫面小圖示說明（圖文並茂）：直接用遊戲裡的吐司、三明治元件畫，跟實際畫面一模一樣。
 * 全部是靜態圖示（aria-hidden），文字說明另外寫給螢幕閱讀器。
 */
export function uiGuide() {
  const fig = (cls, ...kids) => h('div', { class: `gd-fig ${cls}`, 'aria-hidden': 'true' }, ...kids);
  const tag = (text, cls = '') => h('span', { class: `gd-tag ${cls}` }, text);
  const hc = (card, label, cls = '') => h('span', { class: `gd-hc ${cls}` }, label ? tag(label, cls) : null, card);
  const item = (figure, title, desc) => h('li', { class: 'gd-item' }, figure, h('div', { class: 'gd-text' }, h('b', {}, title), h('span', {}, desc)));
  const arrow = () => h('span', { class: 'gd-arrow' }, '→');
  return h(
    'section',
    { class: 'ui-guide', 'aria-label': '畫面小圖示說明' },
    h('h3', {}, '畫面小圖示說明'),
    h('p', { class: 'gd-lead' }, '看懂這些小圖示，馬上就能上手！'),
    h(
      'ol',
      { class: 'gd-list' },
      item(fig('', cardBack(), cardBack()), '金黃吐司', '還沒公開的牌，誰都看不到數字'),
      item(fig('', cardFace(9), cardFace(4)), '白吐司', '已經翻開，所有人都看得到'),
      item(fig('', cardOwn(3), cardOwn(8)), '你的手牌', '金黃色帶數字：只有你自己看得到'),
      item(fig('', hc(cardOwn(5, 'gd-sm'), '最小', 'edge'), hc(cardOwn(7, 'gd-sm')), hc(cardOwn(11, 'gd-sm'), '最大', 'edge')), '最小／最大', '每個人的手牌只能翻最小或最大的那張'),
      item(fig('called', hc(cardOwn(2, 'gd-sm')), hc(cardFace(12, 'gd-sm'), '小橘叫了', 'call up')), '被叫到了！', '你的牌被翻時會變白、往上跳，並寫出是誰叫的'),
      item(
        fig('opp', h('span', { class: 'gd-opp' }, h('span', { class: 'gd-box' }, '最小'), h('span', { class: 'gd-box on' }, cardFace(10, 'pick-mini'), cardFace(10, 'pick-mini')))),
        '對手框框裡的小吐司',
        '他被翻出來的牌，連續被叫就並排好幾張',
      ),
      item(fig('turn', h('span', { class: 'gd-panel' }, '阿灰'), h('span', { class: 'gd-panel on' }, '小橘')), '土黃色框框', '現在輪到這位玩家；輪到你時，「我的手牌」會變土黃色'),
      item(
        fig('pan', h('span', { class: 'gd-pan' }, h('span', { class: 'gd-pan-row' }, cardBack('gd-xs'), cardFace(6, 'gd-xs'), cardBack('gd-xs')), h('span', { class: 'gd-pan-row slots' }, cardFace(6, 'gd-xxs'), h('i', {}, '2'), h('i', {}, '3')))),
        '烤盤與 1・2・3 格',
        '烤盤是公牌區；下面三格是這回合翻出的牌',
      ),
      item(fig('trio', cardFace(4, 'gd-xs'), cardFace(4, 'gd-xs'), cardFace(4, 'gd-xs'), arrow(), trioChip(4, 'small')), '做出三明治', '同一回合翻出三張一樣的數字，就變成一份三明治'),
      item(fig('win', trioChip(7, 'small'), h('span', { class: 'gd-crown' }, '👑')), '7 的三明治', '做出數字 7 的三明治，立刻獲勝！'),
      item(fig('chain', trioChip(2, 'small'), h('span', { class: 'gd-op' }, '＋'), trioChip(9, 'small')), '連鎖三明治', '標準模式：兩份三明治相加或相差 7 就獲勝（例：2＋5、9－2）'),
      item(fig('fail', cardFace(5, 'gd-xs fail'), cardFace(8, 'gd-xs fail'), arrow(), cardBack('gd-xs'), cardBack('gd-xs')), '配對失敗', '兩張數字不一樣，牌蓋回去，換下一個人'),
    ),
  );
}

export function rulesContent() {
  return h(
    'div',
    { class: 'rules' },
    uiGuide(),
    h('h3', { class: 'rules-title' }, '遊戲規則'),
    h('p', {}, '36 張數字牌（1～12 各 3 張）。每回合翻牌，目標是翻出三張相同的數字，組成「三明治」。'),
    h('h3', {}, '每次翻牌可以選擇'),
    h('ul', {}, h('li', {}, '翻開桌面任意一張未公開的牌'), h('li', {}, '要求任一玩家公開「目前最小」或「最大」的手牌'), h('li', {}, '公開自己的最小或最大手牌')),
    h('h3', {}, '翻牌結果'),
    h('ul', {}, h('li', {}, '第二張數字不同：配對失敗，牌放回原位，換下一位'), h('li', {}, '第二張相同：可以翻第三張'), h('li', {}, '三張相同：取得三明治！'), h('li', {}, '同一回合內再次要求同一玩家的最小/最大牌，會跳過已翻出的牌')),
    h('h3', {}, '勝利條件'),
    h('ul', {}, h('li', {}, '數字 7 的三明治：立即獲勝'), h('li', {}, '簡易模式：任意三組三明治'), h('li', {}, '標準模式：兩組「連鎖」三明治，兩數相加或相差 7，例如 1-6、1-8、2-5、2-9、3-4、3-10、4-11、5-12')),
    h('h3', {}, '團隊模式（4 人或 6 人）'),
    h('p', {}, '兩人一隊，隊友座位相對，所有牌發給玩家。開局隊友可秘密交換一張牌；每當有隊伍取得三明治，其他隊伍各獲得一次交換機會。隊友共同累積三明治。'),
    h('p', { class: 'muted small' }, '提示：本遊戲不提供翻牌歷史紀錄，全靠你的記憶力！'),
  );
}








