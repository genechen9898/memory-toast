/**
 * 房間與大廳畫面：首頁、建立房間、等待室、單機練習設定。
 */
import { h, AVATARS, avatarOf, cardFace, toast, toastArt } from './ui.js?v=ac0266e8f7';
import * as E from './game-engine.js?v=ac0266e8f7';
import { LEVELS, LEVEL_LABELS } from './bot.js?v=ac0266e8f7';

export const ONLINE_BOT_NAMES = ['吐司機器人A', '吐司機器人B', '吐司機器人C', '吐司機器人D', '吐司機器人E'];

/** 電腦強度選擇（簡單／普通／強／超強） */
export function levelPicker(level, onChange, { label = '電腦強度', disabled = false } = {}) {
  const row = h('div', { class: 'lv-pick', role: 'radiogroup', 'aria-label': label });
  const paint = (cur) =>
    row.querySelectorAll('.lv-opt').forEach((b) => {
      const on = b.dataset.level === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  for (const l of LEVELS) {
    row.append(
      h('button', {
        type: 'button',
        class: `lv-opt lv-${l}`,
        role: 'radio',
        'data-level': l,
        disabled,
        onclick: () => {
          paint(l);
          onChange?.(l);
        },
      }, LEVEL_LABELS[l]),
    );
  }
  paint(level);
  return row;
}

/** 只顯示強度（非房主看到的） */
export function levelBadge(level) {
  return h('span', { class: `lv-badge lv-${level}` }, LEVEL_LABELS[level] || LEVEL_LABELS.normal);
}

/** − n ＋ 數字調整器 */
function stepper({ id, value, min, max, unit, allowed, onChange }) {
  let v = value;
  const out = h('span', { class: 'step-val', id, 'data-value': v, 'aria-live': 'polite' }, `${v} ${unit}`);
  const ok = (x) => x >= min && x <= max && (!allowed || allowed().includes(x));
  const move = (dir) => {
    let x = v + dir;
    while (x >= min && x <= max && !ok(x)) x += dir;
    if (!ok(x)) return;
    set(x);
    onChange(v);
  };
  const minus = h('button', { type: 'button', class: 'step-btn step-minus', 'aria-label': `減少${unit}`, onclick: () => move(-1) }, '−');
  const plus = h('button', { type: 'button', class: 'step-btn step-plus', 'aria-label': `增加${unit}`, onclick: () => move(1) }, '＋');
  const set = (x) => {
    v = x;
    out.textContent = `${v} ${unit}`;
    out.dataset.value = v;
    minus.disabled = ![...Array(v - min).keys()].some((k) => ok(v - k - 1));
    plus.disabled = ![...Array(max - v).keys()].some((k) => ok(v + k + 1));
  };
  set(v);
  return { el: h('span', { class: 'stepper' }, minus, out, plus), get: () => v, set, refresh: () => set(v) };
}

/** 電腦玩家名單：數量調整 + 每隻電腦各自的強度 + 一鍵統一 */
function botRoster({ count, min, max, allowed, nameOf, idPrefix = 'bot', onChange = () => {} }) {
  let levels = Array.from({ length: max }, () => 'normal');
  const rows = h('div', { class: 'bot-rows' });
  const all = h('select', { id: `${idPrefix}-all-level`, 'aria-label': '全部設為' }, h('option', { value: '' }, '全部設為…'), LEVELS.map((l) => h('option', { value: l }, LEVEL_LABELS[l])));
  const draw = () => {
    rows.replaceChildren(
      ...Array.from({ length: st.get() }, (_, i) =>
        h('div', { class: 'bot-row', 'data-bot': i }, h('span', { class: 'bot-av', 'aria-hidden': 'true' }, `電${i + 1}`), h('b', { class: 'bot-name' }, nameOf(i)), levelPicker(levels[i], (l) => { levels[i] = l; onChange(); }, { label: `${nameOf(i)}的強度` })),
      ),
    );
    all.parentElement && (all.parentElement.hidden = st.get() === 0);
  };
  const st = stepper({ id: `${idPrefix}-count`, value: count, min, max, unit: '隻', allowed, onChange: () => { draw(); onChange(); } });
  all.addEventListener('change', () => {
    if (!all.value) return;
    levels = levels.map(() => all.value);
    all.value = '';
    draw();
    onChange();
  });
  const el = h('div', { class: 'bot-roster' }, h('div', { class: 'field-row' }, h('span', { class: 'field-label' }, '電腦玩家'), st.el), rows, h('div', { class: 'bot-all' }, all));
  draw();
  return { el, count: () => st.get(), levels: () => levels.slice(0, st.get()), stepper: st, redraw: draw };
}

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
export function settingsForm(initial = {}, { withBots = false } = {}) {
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

  // 建立房間：真人上限 + 電腦（總人數 3～6）
  let humans = null;
  let roster = null;
  let summary = null;
  let valid = () => true;
  if (withBots) {
    humans = h('select', { id: 'max-humans' }, [1, 2, 3, 4, 5, 6].map((n) => h('option', { value: n, selected: n === 3 }, `${n} 人`)));
    summary = h('div', { class: 'mix-summary', id: 'mix-summary', 'aria-live': 'polite' });
    const total = () => Number(humans.value) + roster.count();
    valid = () => total() >= 3 && total() <= 6 && (!team.checked || total() === 4 || total() === 6);
    const paint = () => {
      const t = total();
      summary.textContent = valid() ? `本房：真人 ${humans.value} ＋ 電腦 ${roster.count()} ＝ ${t} 人` : t < 3 ? `總人數 ${t} 人：至少需要 3 人` : t > 6 ? `總人數 ${t} 人：最多 6 人` : `團隊模式需要剛好 4 或 6 人（目前 ${t} 人）`;
      summary.classList.toggle('bad', !valid());
      [...humans.options].forEach((o) => (o.disabled = Number(o.value) + roster.count() > 6));
      roster.stepper.refresh();
      initialOnChange();
    };
    let initialOnChange = () => {};
    roster = botRoster({ count: 0, min: 0, max: 5, allowed: () => [0, 1, 2, 3, 4, 5].filter((n) => n + Number(humans.value) <= 6), nameOf: (i) => ONLINE_BOT_NAMES[i], idPrefix: 'room-bot', onChange: () => paint() });
    humans.addEventListener('change', paint);
    team.addEventListener('change', paint);
    paint();
    var setOnChange = (fn) => { initialOnChange = fn; fn(); };
  }
  const el = h(
    'div',
    { class: 'form' },
    field('房間名稱', name),
    withBots ? field('真人玩家上限', humans) : field('總人數上限（含電腦）', max),
    withBots ? roster.el : null,
    withBots ? h('p', { class: 'field-hint' }, '總人數 3～6 人：真人 ＋ 電腦最多 6 人。電腦只看得到公開資訊與自己的手牌。') : null,
    withBots ? summary : null,
    field('遊戲模式', mode),
    h('label', { class: 'check' }, team, h('span', {}, '團隊模式（兩人一隊，隊友座位相對）')),
    teamHint,
    field('回合時間限制', limit),
    field('翻牌結果展示時間', reveal),
    h('label', { class: 'check' }, sound, h('span', {}, '開啟遊戲音效')),
  );
  return {
    el,
    valid,
    onValidity: (fn) => withBots && setOnChange(fn),
    value: () => ({
      roomName: name.value.trim(),
      settings: { maxPlayers: withBots ? Number(humans.value) + roster.count() : Number(max.value), mode: mode.value, teamMode: team.checked, turnTimeLimitSec: Number(limit.value), soundEnabled: sound.checked, revealMs: Number(reveal.value) },
      bots: withBots ? roster.levels().map((level) => ({ level })) : undefined,
    }),
  };
}

export function renderCreate(root, { onSubmit, onBack }) {
  const form = settingsForm({}, { withBots: true });
  const btn = h('button', { class: 'btn primary block', id: 'btn-create-submit' }, '建立房間');
  form.onValidity(() => (btn.disabled = !form.valid()));
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = '建立中…';
    try {
      await onSubmit(form.value());
    } finally {
      btn.disabled = !form.valid();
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
  const notReady = list.filter((p) => p.uid !== room.hostId && !p.ready && !p.isBot);
  const botCount = list.filter((p) => p.isBot).length;
  const emptySeats = Math.max(0, s.maxPlayers - n);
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
      h('section', { class: 'card-panel' }, h('h2', {}, `玩家 ${n} / ${s.maxPlayers}`, botCount ? h('span', { class: 'small muted' }, `（真人 ${n - botCount} ＋ 電腦 ${botCount}）`) : null), h('p', { class: 'small muted' }, MODE_TEXT(s)), h('ul', { class: 'player-list' }, list.map((p) => {
        if (p.isBot) {
          return h(
            'li',
            { class: 'player bot', 'data-bot': p.uid },
            h('span', { class: 'avatar' }, avatarOf(p.avatar)),
            h('span', { class: 'pname' }, p.nickname, h('span', { class: 'tag bot' }, '電腦')),
            isHost ? levelPicker(p.level || 'normal', (l) => a.onBotLevel(p.uid, l), { label: `${p.nickname}的強度` }) : levelBadge(p.level || 'normal'),
            isHost ? h('button', { class: 'bot-remove', 'aria-label': `移除${p.nickname}`, onclick: () => a.onRemoveBot(p.uid) }, '✕') : null,
          );
        }
        const online = presence?.[p.uid]?.online;
        return h(
          'li',
          { class: `player ${online ? '' : 'offline'}` },
          h('span', { class: 'avatar' }, avatarOf(p.avatar)),
          h('span', { class: 'pname' }, p.nickname, p.uid === me ? h('span', { class: 'tag' }, '你') : null),
          p.uid === room.hostId ? h('span', { class: 'crown', 'aria-label': '房主' }, '👑') : null,
          h('span', { class: `dot ${online ? 'on' : 'off'}`, 'aria-label': online ? '在線' : '離線' }),
          h('span', { class: `ready ${p.uid === room.hostId || p.ready ? 'yes' : ''}` }, p.uid === room.hostId ? '房主' : p.ready ? '已準備' : '未準備'),
        );
      }), Array.from({ length: emptySeats }, () => h('li', { class: 'player empty-seat' }, h('span', { class: 'avatar' }, '？'), h('span', { class: 'pname muted' }, '等待真人加入…')))),
      isHost ? h('button', { class: 'btn small block', id: 'btn-add-bot', disabled: n >= 6 || botCount >= 5, onclick: a.onAddBot }, '🤖 ＋ 加入電腦') : null,
      h('p', { class: 'small muted' }, '電腦永遠是「已準備」；開局前房主還能改強度或移除電腦。')),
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
  const team = h('input', { type: 'checkbox', id: 'off-team' });
  const roster = botRoster({ count: 3, min: 2, max: 5, allowed: () => (team.checked ? [3, 5] : [2, 3, 4, 5]), nameOf: (i) => `電腦 ${i + 1}`, idPrefix: 'bot' });
  const mode = h('select', { id: 'off-mode' }, h('option', { value: 'simple' }, '簡易模式'), h('option', { value: 'standard', selected: true }, '標準模式'));

  const reveal = h('select', { id: 'off-reveal' }, E.REVEAL_CHOICES.map((v) => h('option', { value: v, selected: v === E.DEFAULT_REVEAL_MS }, `${v / 1000} 秒`)));
  const sync = () => {
    const n = roster.count();
    if (team.checked && n !== 3 && n !== 5) {
      roster.stepper.set(n < 4 ? 3 : 5);
      roster.redraw();
    }
    roster.stepper.refresh();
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
        roster.el,
        field('遊戲模式', mode),
        h('label', { class: 'check' }, team, h('span', {}, '團隊模式（4 或 6 人）')),
        field('翻牌結果展示時間', reveal),
        h('button', { class: 'btn primary block', id: 'btn-offline-start', onclick: () => onStart({ botCount: roster.count(), levels: roster.levels(), mode: mode.value, teamMode: team.checked, revealMs: Number(reveal.value) }) }, '開始練習'),
      ),
      h('div', { class: 'card-panel demo-cards', 'aria-hidden': 'true' }, [1, 4, 7, 9, 12].map((v) => cardFace(v, 'mini'))),
    ),
  );
}








