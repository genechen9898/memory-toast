/**
 * 房間與大廳畫面：首頁、建立房間、等待室、單機練習設定。
 */
import { h, AVATARS, avatarOf, cardFace, toast, toastArt } from './ui.js?v=e682e9ddb2';
import * as E from './game-engine.js?v=e682e9ddb2';

export function logo() {
  const el = toastArt('back');
  el.classList.add('logo-mark');
  return el;
}

function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('span', { class: 'field-hint' }, hint) : null);
}

function avatarPicker(current, onPick) {
  const row = h('div', { class: 'avatar-picker', role: 'radiogroup', 'aria-label': '選擇頭像' });
  for (const [k, emo] of Object.entries(AVATARS)) {
    row.append(
      h('button', {
        type: 'button',
        class: `avatar-opt ${k === current ? 'sel' : ''}`,
        role: 'radio',
        'aria-checked': String(k === current),
        'aria-label': k,
        onclick: (e) => {
          row.querySelectorAll('.avatar-opt').forEach((b) => {
            b.classList.remove('sel');
            b.setAttribute('aria-checked', 'false');
          });
          e.currentTarget.classList.add('sel');
          e.currentTarget.setAttribute('aria-checked', 'true');
          onPick(k);
        },
      }, emo),
    );
  }
  return row;
}

export function renderHome(root, opts) {
  const { prefs, recent, roomParam, configured, emulator } = opts;
  let avatar = prefs.avatar || 'fox';
  const nick = h('input', { id: 'nickname', type: 'text', maxlength: 12, autocomplete: 'nickname', enterkeyhint: 'done', placeholder: '例如：小明', value: prefs.nickname || '' });
  const code = h('input', { id: 'room-code', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 6, autocomplete: 'off', placeholder: '6 位數房間代碼', value: roomParam || '' });
  const getNick = () => {
    const v = nick.value.trim();
    if (!v) {
      toast('請先輸入暱稱', 'warn');
      nick.focus();
      return null;
    }
    return v;
  };
  const save = () => opts.onPrefs({ nickname: nick.value.trim(), avatar });

  const joinBlock = h(
    'div',
    { class: `card-panel ${roomParam ? 'highlight' : ''}` },
    h('h2', {}, roomParam ? `受邀加入房間 ${roomParam}` : '加入房間'),
    field('房間代碼', code),
    h(
      'button',
      {
        class: 'btn primary block',
        id: 'btn-join',
        disabled: !configured,
        onclick: () => {
          const n = getNick();
          if (!n) return;
          const c = code.value.replace(/\D/g, '');
          if (c.length !== 6) return toast('房間代碼必須是 6 位數字', 'warn');
          save();
          opts.onJoin(c);
        },
      },
      '加入房間',
    ),
  );

  const recentBlock = recent.length
    ? h(
        'div',
        { class: 'card-panel' },
        h('h2', {}, '繼續上次遊戲'),
        h(
          'ul',
          { class: 'recent' },
          recent.map((r) =>
            h(
              'li',
              {},
              h('button', { class: 'btn block ghost', disabled: !configured, onclick: () => { if (getNick()) { save(); opts.onContinue(r); } } }, h('strong', {}, r.roomId), ' ', h('span', { class: 'muted' }, r.name || ''), h('span', { class: 'small muted' }, ` · ${new Date(r.at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`)),
            ),
          ),
        ),
        h('button', { class: 'btn small ghost', disabled: !configured, onclick: () => { if (getNick()) { save(); opts.onRecover(); } } }, '使用房主給的座位恢復碼'),
      )
    : null;

  root.replaceChildren(
    h(
      'main',
      { class: 'home' },
      h('header', { class: 'hero' }, logo(), h('h1', {}, h('span', { class: 'hero-title' }, '記憶烤吐司'), h('small', {}, '記憶推理數字牌')), h('p', { class: 'muted' }, '3～6 人即時連線 · 免註冊 · 手機電腦都能玩')),
      opts.standalone
        ? h('div', { class: 'notice warn', role: 'note', id: 'standalone-notice' }, '這是離線預覽版（standalone.html），只能玩單機練習。多人連線請使用正式網站的 index.html。')
        : !configured
        ? h('div', { class: 'notice warn', role: 'note' }, '多人連線尚未設定（需要部署 Firebase 後端，請見 README）。目前可以先玩「單機練習」。')
        : emulator
          ? h('div', { class: 'notice', role: 'note' }, '開發模式：已連線到本機 Firebase Emulator')
          : null,
      h('div', { class: 'card-panel' }, h('h2', {}, '你的暱稱'), field('暱稱', nick, '只需要暱稱，系統會自動建立匿名身分'), h('div', { class: 'field-label' }, '頭像'), avatarPicker(avatar, (a) => { avatar = a; save(); })),
      roomParam ? joinBlock : null,
      h(
        'div',
        { class: 'card-panel actions' },
        h('button', { class: 'btn primary block', id: 'btn-create', disabled: !configured, onclick: () => { if (getNick()) { save(); opts.onCreate(); } } }, '＋ 建立房間'),
        h('button', { class: 'btn block', id: 'btn-offline', onclick: () => { save(); opts.onOffline(); } }, '🤖 單機練習（離線）'),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: opts.onRules }, '📖 遊戲規則'), h('button', { class: 'btn ghost', onclick: opts.onSettings }, '🔊 音效與動畫')),
        h('button', { class: 'btn link privacy-link', onclick: opts.onPrivacy }, '🔒 隱私與安全說明'),
      ),
      roomParam ? null : joinBlock,
      recentBlock,
    ),
  );
  if (!prefs.nickname) setTimeout(() => nick.focus({ preventScroll: true }), 50);
}

/** 房間設定表單（建立房間與房主修改設定共用） */
export function settingsForm(initial = {}) {
  const s = { maxPlayers: 4, mode: 'standard', teamMode: false, turnTimeLimitSec: 0, soundEnabled: true, revealMs: E.DEFAULT_REVEAL_MS, ...initial };
  const name = h('input', { id: 'room-name', type: 'text', maxlength: 20, placeholder: '例如：週五桌遊夜', value: initial.roomName || '' });
  const max = h('select', { id: 'max-players' }, [3, 4, 5, 6].map((n) => h('option', { value: n, selected: s.maxPlayers === n }, `${n} 人`)));
  const mode = h('select', { id: 'mode' }, h('option', { value: 'simple', selected: s.mode === 'simple' }, '簡易模式（任三組獲勝）'), h('option', { value: 'standard', selected: s.mode === 'standard' }, '標準模式（兩組連鎖獲勝）'));
  const team = h('input', { id: 'team-mode', type: 'checkbox', checked: s.teamMode });
  const limit = h('select', { id: 'time-limit' }, [[0, '不限時'], [30, '30 秒'], [60, '60 秒'], [90, '90 秒'], [120, '120 秒']].map(([v, l]) => h('option', { value: v, selected: s.turnTimeLimitSec === v }, l)));
  const sound = h('input', { id: 'room-sound', type: 'checkbox', checked: s.soundEnabled });
  const reveal = h('select', { id: 'reveal-ms' }, E.REVEAL_CHOICES.map((v) => h('option', { value: v, selected: E.snapRevealMs(s.revealMs) === v }, `${v / 1000} 秒`)));
  const teamHint = h('span', { class: 'field-hint' }, '團隊模式需要剛好 4 或 6 人');
  const syncTeam = () => {
    [...max.options].forEach((o) => (o.disabled = team.checked && !['4', '6'].includes(o.value)));
    if (team.checked && !['4', '6'].includes(max.value)) max.value = '4';
  };
  team.addEventListener('change', syncTeam);
  syncTeam();
  const el = h(
    'div',
    { class: 'form' },
    field('房間名稱', name),
    field('玩家人數上限', max),
    field('遊戲模式', mode),
    h('label', { class: 'check' }, team, h('span', {}, '團隊模式（兩人一隊，隊友座位相對）')),
    teamHint,
    field('回合時間限制', limit),
    field('翻牌結果展示時間', reveal),
    h('label', { class: 'check' }, sound, h('span', {}, '開啟遊戲音效')),
  );
  return {
    el,
    value: () => ({
      roomName: name.value.trim(),
      settings: { maxPlayers: Number(max.value), mode: mode.value, teamMode: team.checked, turnTimeLimitSec: Number(limit.value), soundEnabled: sound.checked, revealMs: Number(reveal.value) },
    }),
  };
}

export function renderCreate(root, { onSubmit, onBack }) {
  const form = settingsForm();
  const btn = h('button', { class: 'btn primary block', id: 'btn-create-submit' }, '建立房間');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = '建立中…';
    try {
      await onSubmit(form.value());
    } finally {
      btn.disabled = false;
      btn.textContent = '建立房間';
    }
  });
  root.replaceChildren(h('main', { class: 'page' }, h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': '返回', onclick: onBack }, '←'), h('h1', {}, '建立房間')), h('div', { class: 'card-panel' }, form.el, btn)));
}

const MODE_TEXT = (s) => `${s.teamMode ? '團隊' : '個人'} · ${s.mode === 'simple' ? '簡易' : '標準'}模式 · ${s.turnTimeLimitSec ? `每回合 ${s.turnTimeLimitSec} 秒` : '不限時'} · 展示 ${s.revealMs / 1000} 秒`;

export function renderWaiting(root, m, a) {
  const { room, players, presence, me } = m;
  const list = Object.values(players || {}).sort((x, y) => x.seat - y.seat);
  const isHost = room.hostId === me;
  const meP = players[me];
  const n = list.length;
  const s = room.settings;
  const notReady = list.filter((p) => p.uid !== room.hostId && !p.ready);
  let blocker = '';
  if (n < 3) blocker = '至少需要 3 位玩家';
  else if (s.teamMode && n !== 4 && n !== 6) blocker = '團隊模式需要剛好 4 或 6 位玩家';
  else if (notReady.length) blocker = `等待 ${notReady.length} 位玩家準備`;
  const invite = m.inviteUrl;

  root.replaceChildren(
    h(
      'main',
      { class: 'page waiting' },
      h('header', { class: 'page-head' }, h('h1', {}, room.name || '等待室')),
      h(
        'section',
        { class: 'card-panel code-panel' },
        h('div', { class: 'muted small' }, '房間代碼'),
        h('div', { class: 'room-code', id: 'room-code-display', 'aria-label': `房間代碼 ${room.roomId}` }, room.roomId),
        h('div', { class: 'invite' }, h('input', { class: 'invite-url', readonly: true, value: invite, 'aria-label': '邀請連結', onfocus: (e) => e.target.select() })),
        h('div', { class: 'row' }, navigator.share ? h('button', { class: 'btn primary', onclick: a.onShare }, '📤 分享邀請') : null, h('button', { class: 'btn', id: 'btn-copy', onclick: a.onCopy }, '📋 複製連結')),
      ),
      h('section', { class: 'card-panel' }, h('h2', {}, `玩家 ${n} / ${s.maxPlayers}`), h('p', { class: 'small muted' }, MODE_TEXT(s)), h('ul', { class: 'player-list' }, list.map((p) => {
        const online = presence?.[p.uid]?.online;
        return h(
          'li',
          { class: `player ${online ? '' : 'offline'}` },
          h('span', { class: 'avatar' }, avatarOf(p.avatar)),
          h('span', { class: 'pname' }, p.nickname, p.uid === me ? h('span', { class: 'tag' }, '你') : null),
          p.uid === room.hostId ? h('span', { class: 'crown', 'aria-label': '房主' }, '👑') : null,
          h('span', { class: `dot ${online ? 'on' : 'off'}`, 'aria-label': online ? '在線' : '離線' }),
          h('span', { class: `ready ${p.uid === room.hostId || p.ready ? 'yes' : ''}` }, p.uid === room.hostId ? '房主' : p.ready ? '已準備' : '未準備'),
          isHost && p.uid !== me && room.status !== 'lobby' ? null : null,
        );
      }))),
      h(
        'section',
        { class: 'card-panel actions' },
        isHost
          ? [
              h('button', { class: 'btn primary block', id: 'btn-start', disabled: !!blocker, onclick: a.onStart }, blocker || '開始遊戲'),
              h('button', { class: 'btn block', onclick: a.onEditSettings }, '⚙ 修改房間設定'),
            ]
          : h('button', { class: `btn block ${meP?.ready ? '' : 'primary'}`, id: 'btn-ready', onclick: () => a.onReady(!meP?.ready) }, meP?.ready ? '取消準備' : '我準備好了'),
        h('button', { class: 'btn ghost block', id: 'btn-leave', onclick: a.onLeave }, '離開房間'),
      ),
    ),
  );
}

export function renderOfflineSetup(root, { onStart, onBack }) {
  const bots = h('select', { id: 'bot-count' }, [2, 3, 4, 5].map((n) => h('option', { value: n, selected: n === 3 }, `${n} 位電腦玩家（共 ${n + 1} 人）`)));
  const mode = h('select', { id: 'off-mode' }, h('option', { value: 'simple' }, '簡易模式'), h('option', { value: 'standard', selected: true }, '標準模式'));
  const team = h('input', { type: 'checkbox', id: 'off-team' });
  const diff = h('select', { id: 'difficulty' }, h('option', { value: 'easy' }, '簡單'), h('option', { value: 'normal', selected: true }, '普通'));
  const reveal = h('select', { id: 'off-reveal' }, E.REVEAL_CHOICES.map((v) => h('option', { value: v, selected: v === E.DEFAULT_REVEAL_MS }, `${v / 1000} 秒`)));
  const sync = () => {
    [...bots.options].forEach((o) => (o.disabled = team.checked && !['3', '5'].includes(o.value)));
    if (team.checked && !['3', '5'].includes(bots.value)) bots.value = '3';
  };
  team.addEventListener('change', sync);
  root.replaceChildren(
    h(
      'main',
      { class: 'page' },
      h('header', { class: 'page-head' }, h('button', { class: 'icon-btn', 'aria-label': '返回', onclick: onBack }, '←'), h('h1', {}, '單機練習')),
      h('div', { class: 'notice', role: 'note' }, '單機練習完全在這台裝置上執行，不會連線，也不會儲存進度。電腦玩家只能看到公開資訊與自己的手牌。'),
      h(
        'div',
        { class: 'card-panel form' },
        field('電腦玩家', bots),
        field('遊戲模式', mode),
        h('label', { class: 'check' }, team, h('span', {}, '團隊模式（4 或 6 人）')),
        field('電腦難度', diff),
        field('翻牌結果展示時間', reveal),
        h('button', { class: 'btn primary block', id: 'btn-offline-start', onclick: () => onStart({ botCount: Number(bots.value), mode: mode.value, teamMode: team.checked, difficulty: diff.value, revealMs: Number(reveal.value) }) }, '開始練習'),
      ),
      h('div', { class: 'card-panel demo-cards', 'aria-hidden': 'true' }, [1, 4, 7, 9, 12].map((v) => cardFace(v, 'mini'))),
    ),
  );
}








