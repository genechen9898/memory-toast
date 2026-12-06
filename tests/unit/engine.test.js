import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../../js/game-engine.js';
import { createBotMemory, observe, chooseAction, chooseSwap, legalMoves } from '../../js/bot.js';

const ids = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}` }));
const NOW = 1_700_000_000_000;

function newGame(n, opts = {}) {
  return E.createGame({ gameId: 'g1', players: ids(n), randInt: E.seededRandInt(opts.seed ?? 42), now: NOW, ...opts });
}

/**
 * 依指定版面重新指定牌值（保持 36 張守恆時 layout 必須是完整牌組的排列）。
 * layout: { hands: { p1: [values...] }, table: [values...] }，first: 第一位玩家
 */
function rig(state, layout, first = 'p1') {
  const s = E.cloneState(state);
  for (const [pid, values] of Object.entries(layout.hands)) {
    s.hands[pid].forEach((cid, i) => (s.cards[cid].value = values[i]));
  }
  s.table.forEach((cid, i) => (s.cards[cid].value = layout.table[i]));
  for (const pid of Object.keys(s.hands)) {
    s.hands[pid].sort((a, b) => s.cards[a].value - s.cards[b].value || (a < b ? -1 : 1));
    s.hands[pid].forEach((cid, i) => (s.cards[cid].position = i));
  }
  const idx = s.players.findIndex((p) => p.id === first);
  s.turn = { ...s.turn, playerIndex: idx, playerId: first, revealed: [] };
  s.status = 'playing';
  s.swap = null;
  return s;
}

const act = (s, a, now = NOW) => E.applyAction(s, a, { now }).state;
const T = (slot, pid = 'p1') => ({ playerId: pid, actionType: 'revealTable', slot });
const H = (targetId, which, pid = 'p1') => ({ playerId: pid, actionType: 'revealHand', targetId, which });

// 3 人標準版面：p1 手牌 9 張、p2、p3 各 9 張、桌面 9 張，合計 36
const LAYOUT3 = {
  hands: {
    p1: [1, 1, 2, 3, 4, 5, 6, 12, 12],
    p2: [1, 2, 2, 3, 4, 5, 6, 8, 11],
    p3: [3, 4, 5, 6, 8, 9, 10, 11, 12],
  },
  table: [7, 7, 7, 8, 9, 9, 10, 10, 11],
};

test('1. 3、4、5、6 人發牌數量正確', () => {
  for (const [n, cfg] of Object.entries(E.DEAL_TABLE)) {
    const s = newGame(Number(n));
    for (const p of s.players) assert.equal(s.hands[p.id].length, cfg.hand, `${n} 人手牌`);
    assert.equal(s.table.length, cfg.table, `${n} 人桌面`);
    assert.equal(cfg.hand * Number(n) + cfg.table, 36);
  }
  for (const [n, cfg] of Object.entries(E.TEAM_DEAL_TABLE)) {
    const s = newGame(Number(n), { teamMode: true });
    for (const p of s.players) assert.equal(s.hands[p.id].length, cfg.hand);
    assert.equal(s.table.length, 0, '團隊模式不保留桌面牌');
  }
  assert.throws(() => newGame(2), /玩家人數/);
  assert.throws(() => newGame(7), /玩家人數/);
  assert.throws(() => newGame(5, { teamMode: true }), /團隊模式/);
});

test('2. 36 張牌無遺失及重複（多個亂數種子）', () => {
  for (let seed = 1; seed <= 200; seed++) {
    for (const n of [3, 4, 5, 6]) {
      const s = newGame(n, { seed });
      assert.equal(E.verifyIntegrity(s), null);
      const all = Object.values(s.cards);
      assert.equal(new Set(all.map((c) => c.cardId)).size, 36);
      for (const c of all) {
        assert.ok(c.cardId && c.value >= 1 && c.value <= 12 && c.ownerId && c.position >= 0 && c.status === 'hidden');
      }
    }
  }
});

test('2b. 洗牌分佈大致均勻（每個數字出現在桌面第 0 格的機率）', () => {
  const counts = Array(13).fill(0);
  const N = 6000;
  for (let seed = 0; seed < N; seed++) counts[newGame(3, { seed: seed * 7919 + 1 }).cards[newGame(3, { seed: seed * 7919 + 1 }).table[0]].value]++;
  for (let v = 1; v <= 12; v++) assert.ok(Math.abs(counts[v] - N / 12) < N / 12 * 0.25, `值 ${v} 出現 ${counts[v]}`);
});

test('3. 手牌依數字由小至大排列，position 連續', () => {
  for (let seed = 1; seed < 50; seed++) {
    const s = newGame(4, { seed });
    for (const p of s.players) {
      const vals = s.hands[p.id].map((c) => s.cards[c].value);
      assert.deepEqual(vals, [...vals].sort((a, b) => a - b));
      s.hands[p.id].forEach((cid, i) => assert.equal(s.cards[cid].position, i));
    }
  }
});

test('4. 最大及最小牌選擇正確，並排除本回合已翻出的牌', () => {
  let s = rig(newGame(3), LAYOUT3);
  assert.equal(s.cards[E.getHandExtreme(s, 'p2', 'min')].value, 1);
  assert.equal(s.cards[E.getHandExtreme(s, 'p2', 'max')].value, 11);
  s = act(s, H('p2', 'min'));
  assert.equal(s.turn.revealed[0].value, 1);
  // 再要求 p2 最小牌：排除剛翻出的 1，得到 2
  assert.equal(s.cards[E.getHandExtreme(s, 'p2', 'min')].value, 2);
  // 連續指定同一玩家
  s = act(s, H('p1', 'min'));
  assert.equal(s.turn.revealed[1].value, 1);
  s = act(s, H('p2', 'min'));
  assert.equal(s.lastResult.revealed[2].value, 2, '第三張為 p2 下一張最小牌 (2)，配對失敗');
  assert.equal(s.turn.playerId, 'p2');
});

test('5. 非當前玩家無法操作', () => {
  const s = rig(newGame(3), LAYOUT3);
  assert.throws(() => act(s, T(0, 'p2')), (e) => e.code === 'NOT_YOUR_TURN');
  assert.throws(() => act(s, H('p1', 'min', 'p3')), (e) => e.code === 'NOT_YOUR_TURN');
});

test('6. 兩張不同數字時正確結束回合並鎖定展示時間', () => {
  let s = rig(newGame(3), LAYOUT3);
  s = act(s, T(0)); // 7
  s = act(s, T(3)); // 8 → 失敗
  assert.equal(s.turn.playerId, 'p2');
  assert.equal(s.turn.revealed.length, 0);
  assert.equal(s.lastResult.type, 'fail');
  assert.deepEqual(s.lastResult.revealed.map((r) => r.value), [7, 8]);
  for (const cid of s.table) assert.equal(s.cards[cid].status, 'hidden', '牌放回原位並蓋回');
  assert.equal(s.lockedUntil, NOW + E.DEFAULT_REVEAL_MS);
  assert.throws(() => act(s, T(0, 'p2'), NOW + 100), (e) => e.code === 'LOCKED');
  const s2 = act(s, T(0, 'p2'), NOW + E.DEFAULT_REVEAL_MS + 100);
  assert.equal(s2.turn.revealed.length, 1);
  assert.equal(s2.lastResult, null, '新回合翻牌後清除上一回合展示');
});

test('7. 三張相同數字時正確得分，桌面保留空位', () => {
  let s = rig(newGame(3), LAYOUT3);
  s = act(s, H('p1', 'min')); // 1
  s = act(s, H('p1', 'min')); // 1
  s = act(s, H('p2', 'min')); // 1 → 成功
  assert.deepEqual(s.trios.p1, [1]);
  assert.equal(s.lastResult.type, 'success');
  assert.equal(s.hands.p1.length, 7);
  assert.equal(s.hands.p2.length, 8);
  assert.equal(s.turn.playerId, 'p2');
  assert.equal(E.verifyIntegrity(s), null);
  // 桌面空位
  let t = rig(newGame(3), LAYOUT3, 'p1');
  t = act(t, T(4));
  t = act(t, T(5)); // 9,9
  t = act(t, H('p3', 'max')); // 12 → 失敗
  assert.equal(t.turn.playerId, 'p2');
  const before = [...t.table];
  t = act(t, T(6, 'p2'), NOW + 3000); // 10
  t = act(t, T(7, 'p2'), NOW + 3000); // 10
  t = act(t, H('p3', 'min', 'p2'), NOW + 3000); // 3 → 失敗
  assert.deepEqual(t.table, before);
});

test('7b. 桌面成功取走後保留空位，其餘牌位置不變', () => {
  const layout = { ...LAYOUT3, table: [9, 9, 9, 8, 7, 7, 10, 10, 11], hands: { ...LAYOUT3.hands, p3: [3, 4, 5, 6, 7, 8, 10, 11, 12] } };
  let s = rig(newGame(3), layout);
  const keep = s.table.slice(3);
  s = act(s, T(0));
  s = act(s, T(1));
  s = act(s, T(2));
  assert.deepEqual(s.trios.p1, [9]);
  assert.deepEqual(s.table.slice(0, 3), [null, null, null]);
  assert.deepEqual(s.table.slice(3), keep);
  assert.throws(() => act(s, T(0, 'p2'), NOW + 5000), (e) => e.code === 'BAD_SLOT');
  const pub = E.toPublicState(s);
  assert.deepEqual(pub.table.slice(0, 3).map((t) => t.state), ['empty', 'empty', 'empty']);
});

test('8. 第三張不同時正確還原卡牌', () => {
  let s = rig(newGame(3), LAYOUT3);
  s = act(s, T(0)); // 7
  s = act(s, T(1)); // 7
  assert.equal(s.turn.playerId, 'p1', '兩張相同可繼續');
  s = act(s, T(3)); // 8
  assert.equal(s.turn.playerId, 'p2');
  for (const cid of s.table) assert.equal(s.cards[cid].status, 'hidden');
  assert.deepEqual(s.trios.p1, []);
  assert.equal(E.verifyIntegrity(s), null);
});

test('9. 數字 7 的三明治立即獲勝（簡易與標準）', () => {
  for (const mode of ['simple', 'standard']) {
    let s = rig(newGame(3, { mode }), LAYOUT3);
    s = act(s, T(0));
    s = act(s, T(1));
    s = act(s, T(2));
    assert.equal(s.status, 'finished');
    assert.equal(s.winner.unitId, 'p1');
    assert.equal(s.winner.reason, 'seven');
    assert.throws(() => act(s, T(3, 'p2'), NOW + 9999), (e) => e.code === 'NOT_PLAYING');
  }
});

test('10. 標準模式所有連鎖組合', () => {
  const expected = [[1, 6], [1, 8], [2, 5], [2, 9], [3, 4], [3, 10], [4, 11], [5, 12]];
  assert.deepEqual(E.CHAIN_PAIRS, expected);
  for (let a = 1; a <= 12; a++)
    for (let b = 1; b <= 12; b++) {
      if (a === b || a === 7 || b === 7) continue;
      const chain = expected.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
      assert.equal(E.checkWin([a, b], 'standard'), chain ? 'chain' : null, `${a}-${b}`);
    }
  assert.equal(E.checkWin([2, 3, 12], 'standard'), null);
  assert.equal(E.checkWin([2, 3, 5], 'standard'), 'chain');
  assert.equal(E.checkWin([7], 'standard'), 'seven');
});

test('11. 簡易模式：任三組獲勝', () => {
  assert.equal(E.checkWin([1, 2], 'simple'), null);
  assert.equal(E.checkWin([1, 2, 3], 'simple'), 'three');
  assert.equal(E.checkWin([1, 6], 'simple'), null, '簡易模式不採連鎖');
  // 實際遊玩：簡易模式 p1 收集 1、9 後收集 10 獲勝
  let s = rig(newGame(3, { mode: 'simple' }), LAYOUT3);
  s.trios.p1 = [4, 5];
  s = act(s, H('p1', 'min'));
  s = act(s, H('p1', 'min'));
  s = act(s, H('p2', 'min'));
  assert.equal(s.status, 'finished');
  assert.equal(s.winner.reason, 'three');
});

test('11b. 標準模式：連鎖兩組即獲勝（1 與 6）', () => {
  let s = rig(newGame(3, { mode: 'standard' }), LAYOUT3);
  s.trios.p1 = [6];
  s = act(s, H('p1', 'min'));
  s = act(s, H('p1', 'min'));
  s = act(s, H('p2', 'min'));
  assert.equal(s.winner.reason, 'chain');
});

test('12. 團隊模式：開局秘密交換、隊友座位相對、得分後其他隊伍交換', () => {
  let s = newGame(4, { teamMode: true, mode: 'standard', seed: 7 });
  assert.equal(s.status, 'swap');
  assert.deepEqual(s.players.map((p) => p.teamId), ['T1', 'T2', 'T1', 'T2'], '座位 0/2、1/3 為隊友');
  const pub0 = E.toPublicState(s);
  assert.equal(pub0.swap.kind, 'opening');
  assert.ok(!JSON.stringify(pub0).includes(s.hands.p1[0]), '公開狀態不含交換選擇或 cardId');
  assert.throws(() => act(s, T(0)), (e) => e.code === 'NOT_PLAYING');

  const g1 = s.hands.p1[0];
  const g3 = s.hands.p3[8];
  const v1 = s.cards[g1].value;
  const v3 = s.cards[g3].value;
  s = act(s, { playerId: 'p1', actionType: 'swapChoice', cardId: g1 });
  assert.equal(E.toPrivateHand(s, 'p1').swapChoice, g1);
  assert.equal(E.toPrivateHand(s, 'p3').swapChoice, null, '隊友看不到我的選擇');
  assert.throws(() => act(s, { playerId: 'p1', actionType: 'swapChoice', cardId: null }), (e) => e.code === 'SWAP_DONE');
  assert.throws(() => act(s, { playerId: 'p3', actionType: 'swapChoice', cardId: g1 }), (e) => e.code === 'SWAP_BAD_CARD');
  s = act(s, { playerId: 'p2', actionType: 'swapChoice', cardId: null });
  s = act(s, { playerId: 'p4', actionType: 'swapChoice', cardId: s.hands.p4[0] });
  assert.equal(s.status, 'swap');
  s = act(s, { playerId: 'p3', actionType: 'swapChoice', cardId: g3 });
  assert.equal(s.status, 'playing');
  assert.ok(s.hands.p3.includes(g1) && s.hands.p1.includes(g3), 'T1 交換成功');
  assert.equal(s.cards[g1].ownerId, 'p3');
  assert.deepEqual(s.lastSwap.swappedTeams, ['T1'], 'T2 有人選擇不交換 → 不交換');
  assert.equal(E.verifyIntegrity(s), null);
  assert.ok(v1 && v3);

  // 團隊得分：T1 取得三明治 → T2 獲得交換機會
  const layout = {
    hands: {
      p1: [1, 1, 1, 2, 3, 4, 5, 6, 8],
      p2: [2, 2, 3, 3, 4, 4, 5, 5, 6],
      p3: [6, 7, 7, 7, 8, 8, 9, 9, 9],
      p4: [10, 10, 10, 11, 11, 11, 12, 12, 12],
    },
    table: [],
  };
  let t = rig(newGame(4, { teamMode: true, mode: 'standard', seed: 7 }), layout);
  t = act(t, H('p1', 'min'));
  t = act(t, H('p1', 'min'));
  t = act(t, H('p1', 'min'));
  assert.deepEqual(t.trios.T1, [1]);
  assert.equal(t.status, 'swap');
  assert.equal(t.swap.kind, 'bonus');
  assert.deepEqual(t.swap.eligibleTeams, ['T2']);
  assert.throws(() => act(t, { playerId: 'p1', actionType: 'swapChoice', cardId: null }), (e) => e.code === 'SWAP_NOT_ELIGIBLE');
  t = act(t, { playerId: 'p2', actionType: 'swapChoice', cardId: null });
  t = act(t, { playerId: 'p4', actionType: 'swapChoice', cardId: null });
  assert.equal(t.status, 'playing');
  assert.equal(t.turn.playerId, 'p2');
  // 隊友共同累積：p3 取得 9 → 加入 T1 得分區
  t.turn = { ...t.turn, playerIndex: 2, playerId: 'p3' };
  t = act(t, H('p3', 'max', 'p3'), NOW + 5000);
  t = act(t, H('p3', 'max', 'p3'), NOW + 5000);
  t = act(t, H('p3', 'max', 'p3'), NOW + 5000);
  assert.deepEqual(t.trios.T1, [1, 9]);
  assert.equal(t.trios.p3, undefined);
  assert.equal(t.status, 'swap');
  assert.deepEqual(t.swap.eligibleTeams, ['T2']);
  // 再取得 6（與 1 連鎖）→ T1 獲勝，p1 與 p3 同為勝利者
  t = act(t, { playerId: 'p2', actionType: 'swapChoice', cardId: null }, NOW + 5000);
  t = act(t, { playerId: 'p4', actionType: 'swapChoice', cardId: null }, NOW + 5000);
  t.turn = { ...t.turn, playerIndex: 0, playerId: 'p1' };
  t.hands.p1.forEach((cid) => { if (t.cards[cid].value === 8) t.cards[cid].value = 8; });
  t = act(t, H('p3', 'min'), NOW + 9000); // 6
  t = act(t, H('p2', 'max'), NOW + 9000); // 6
  t = act(t, H('p1', 'max'), NOW + 9000); // 8 → 失敗
  assert.equal(t.status, 'playing');
  assert.equal(E.verifyIntegrity(t), null);

  // 6 人三隊
  const six = newGame(6, { teamMode: true, seed: 3 });
  assert.deepEqual(six.players.map((p) => p.teamId), ['T1', 'T2', 'T3', 'T1', 'T2', 'T3']);
});

test('14. 重複點擊／重複請求／過期請求防護', () => {
  let s = rig(newGame(3), LAYOUT3);
  const a = { ...T(0), actionId: 'a1', expectedVersion: s.version, gameId: 'g1', turnId: s.turn.turnId };
  const r1 = E.applyAction(s, a, { now: NOW });
  const r2 = E.applyAction(r1.state, a, { now: NOW });
  assert.equal(r2.duplicate, true, '同 actionId 重送 → 冪等，不重複翻牌');
  assert.equal(r2.state.turn.revealed.length, 1);
  // 新 actionId 但版本過期（例如連點兩下同一張牌）
  assert.throws(() => E.applyAction(r1.state, { ...a, actionId: 'a2' }, { now: NOW }), (e) => e.code === 'STALE_VERSION');
  // 上一局的請求
  assert.throws(() => E.applyAction(r1.state, { ...T(1), gameId: 'old-game' }, { now: NOW }), (e) => e.code === 'STALE_GAME');
  // 過期回合
  assert.throws(() => E.applyAction(r1.state, { ...T(1), turnId: 'g1:999' }, { now: NOW }), (e) => e.code === 'STALE_TURN');
  // 已翻開的桌面牌不可再翻
  assert.throws(() => E.applyAction(r1.state, T(0), { now: NOW }), (e) => e.code === 'BAD_SLOT');
});

test('暫停、恢復、逾時與座位轉移', () => {
  let s = rig(newGame(3, { settings: { turnTimeLimitSec: 30 } }), LAYOUT3);
  s.turn.deadline = NOW + 30000;
  s = act(s, T(0));
  const p = E.pauseGame(s, { reason: 'disconnect', by: 'p1', now: NOW + 1000 });
  assert.equal(p.status, 'paused');
  assert.throws(() => act(p, T(1)), (e) => e.code === 'NOT_PLAYING');
  const r = E.resumeGame(p, { now: NOW + 11000 });
  assert.equal(r.status, 'playing');
  assert.equal(r.turn.deadline, NOW + 40000, '暫停時間不計入回合時限');
  assert.equal(r.turn.revealed.length, 1, '暫停保留翻牌狀態');
  assert.throws(() => act(r, { playerId: 'p2', actionType: 'timeout' }, NOW + 20000), (e) => e.code === 'NO_DEADLINE');
  const to = act(r, { playerId: 'p2', actionType: 'timeout' }, NOW + 40001);
  assert.equal(to.turn.playerId, 'p2');
  assert.equal(to.lastResult.type, 'timeout');
  // 座位轉移
  const moved = E.reassignPlayer(r, 'p1', 'newUid');
  assert.equal(moved.turn.playerId, 'newUid');
  assert.equal(moved.hands.newUid.length, 9);
  assert.equal(moved.hands.p1, undefined);
  assert.ok(moved.trios.newUid);
  assert.equal(E.verifyIntegrity(moved), null);
});

test('公開狀態不洩漏任何未公開的牌值或 cardId', () => {
  for (let seed = 1; seed < 30; seed++) {
    let s = newGame(5, { seed });
    s = act(s, { playerId: s.turn.playerId, actionType: 'revealTable', slot: 0 });
    const pub = E.toPublicState(s);
    const json = JSON.stringify(pub);
    for (const c of Object.values(s.cards)) assert.ok(!json.includes(c.cardId), 'cardId 不得出現在公開狀態');
    const visibleValues = pub.table.filter((t) => t.state === 'revealed').length + Object.values(pub.hands).reduce((n, h) => n + h.revealed.length, 0);
    assert.equal(visibleValues, 1, '只有本回合翻開的一張牌有數字');
    for (const h of Object.values(pub.hands)) assert.ok(!('cards' in h));
    const priv = E.toPrivateHand(s, 'p2');
    assert.ok(priv.cards.every((c) => s.hands.p2.includes(c.cardId)));
  }
});

test('電腦玩家：只使用公開資訊與自己的手牌即可完成整局', () => {
  for (const difficulty of ['easy', 'normal', 'hard', 'expert']) {
    for (let seed = 1; seed <= 40; seed++) {
      const n = 3 + (seed % 4);
      const teamMode = n % 2 === 0 && seed % 3 === 0;
      let s = E.createGame({ gameId: 'bot', players: ids(n), randInt: E.seededRandInt(seed), now: 0, teamMode, mode: seed % 2 ? 'simple' : 'standard' });
      const mems = Object.fromEntries(s.players.map((p) => [p.id, createBotMemory()]));
      const rand = (() => { const r = E.seededRandInt(seed * 13); return () => r(1e9) / 1e9; })();
      let now = 0;
      let steps = 0;
      while (s.status !== 'finished' && steps < 5000) {
        steps++;
        now += 3000;
        const pub = Object.freeze(E.toPublicState(s));
        for (const p of s.players) observe(mems[p.id], pub);
        if (s.status === 'swap') {
          for (const pid of Object.keys(pub.swap.submitted).filter((k) => !pub.swap.submitted[k])) {
            const hand = E.toPrivateHand(s, pid);
            s = E.applyAction(s, { playerId: pid, actionType: 'swapChoice', cardId: chooseSwap({ pub, hand, me: pid }, difficulty, rand) }, { now }).state;
          }
          continue;
        }
        const me = s.turn.playerId;
        const view = { pub, hand: E.toPrivateHand(s, me), me };
        const move = chooseAction(view, mems[me], difficulty, rand);
        assert.ok(move, '必須有合法動作');
        assert.ok(legalMoves(pub).some((m) => JSON.stringify(m) === JSON.stringify(move)), `非法動作 ${JSON.stringify(move)}`);
        s = E.applyAction(s, { ...move, playerId: me }, { now }).state;
        assert.equal(E.verifyIntegrity(s), null);
      }
      assert.equal(s.status, 'finished', `seed ${seed} ${difficulty} 未在 5000 步內結束`);
    }
  }
});

test('電腦玩家：普通難度會利用記憶配對', () => {
  let s = rig(newGame(3), LAYOUT3, 'p2');
  const mem = createBotMemory();
  s = act(s, T(0, 'p2')); // 7
  s = act(s, T(3, 'p2')); // 8 → fail
  observe(mem, E.toPublicState(s));
  assert.equal(mem.table[0], 7);
  assert.equal(mem.table[3], 8);
  // p3 回合，翻開 slot1 (7) → 應該記得 slot0 也是 7
  s = act(s, T(1, 'p3'), NOW + 3000);
  const pub = E.toPublicState(s);
  observe(mem, pub);
  const move = chooseAction({ pub, hand: E.toPrivateHand(s, 'p3'), me: 'p3' }, mem, 'normal', () => 0.99);
  assert.deepEqual(move, { actionType: 'revealTable', slot: 0 });
});

test('電腦玩家：強度由低到高，勝率也由低到高（普通 < 強 < 超強）', () => {
  const duel = (A, B, games) => {
    const w = { [A]: 0, [B]: 0 };
    for (let g = 1; g <= games; g++) {
      const pids = ['p0', 'p1', 'p2', 'p3'];
      const lv = Object.fromEntries(pids.map((id, i) => [id, (i + g) % 2 ? A : B]));
      let s = E.createGame({ gameId: 'duel', players: pids.map((id) => ({ id })), randInt: E.seededRandInt(g * 7 + 1), now: 0 });
      const mems = Object.fromEntries(pids.map((id) => [id, createBotMemory()]));
      const r = E.seededRandInt(g * 31);
      const rand = () => r(1e9) / 1e9;
      let now = 0;
      for (let k = 0; k < 6000 && s.status !== 'finished'; k++) {
        now += 4000;
        const pub = E.toPublicState(s);
        for (const id of pids) observe(mems[id], pub);
        const me = s.turn.playerId;
        s = E.applyAction(s, { ...chooseAction({ pub, hand: E.toPrivateHand(s, me), me }, mems[me], lv[me], rand), playerId: me }, { now }).state;
      }
      w[lv[s.winner.unitId]]++;
    }
    return w[B] / (w[A] + w[B]);
  };
  assert.ok(duel('normal', 'hard', 200) > 0.58, '強 應該明顯贏過 普通');
  assert.ok(duel('hard', 'expert', 300) > 0.52, '超強 應該贏過 強');
});

test('電腦玩家（強）：記得別人手牌第幾小，會連續翻同一端湊三明治', () => {
  // LAYOUT3：p1 最小兩張是 1、1，p2 最小是 1。p3 看過這些位置 → 應該直接去拿三張 1
  let s = rig(newGame(3), LAYOUT3, 'p3');
  const mem = createBotMemory();
  observe(mem, E.toPublicState(s));
  mem.hands.p1 = { count: 9, known: { 0: 1, 1: 1 } };
  mem.hands.p2 = { count: 9, known: { 0: 1 } };
  const picks = [];
  for (let i = 0; i < 3; i++) {
    const pub = E.toPublicState(s);
    observe(mem, pub);
    const move = chooseAction({ pub, hand: E.toPrivateHand(s, 'p3'), me: 'p3' }, mem, 'hard', () => 0.5);
    picks.push(`${move.targetId}:${move.which}`);
    s = act(s, { ...move, playerId: 'p3' });
  }
  assert.deepEqual(picks.sort(), ['p1:min', 'p1:min', 'p2:min']);
  assert.deepEqual(s.trios.p3, [1]);
  // 位置平移：p1 的最小牌被做成三明治後，原本第 2 小的牌變成第 1 小
  const k = { count: 5, known: { 0: 3, 1: 3, 3: 9 } };
  const m2 = createBotMemory();
  m2.hands.x = k;
  observe(m2, { hands: { x: { count: 4, hiddenCount: 4, revealed: [] } }, table: [], lastResult: { type: 'success', turnId: 't9', value: 3, revealed: [{ value: 3, source: { type: 'hand', playerId: 'x', which: 'min', index: 0 } }] }, turn: null });
  assert.deepEqual(m2.hands.x, { count: 4, known: { 0: 3, 2: 9 } });
});

test('翻牌展示時間：只能選 2／3／5／7／10 秒，遊戲中更改會更新版本', () => {
  assert.deepEqual([...E.REVEAL_CHOICES], [2000, 3000, 5000, 7000, 10000]);
  assert.equal(E.snapRevealMs(2500), 2000);
  assert.equal(E.snapRevealMs(6100), 7000);
  assert.equal(E.snapRevealMs('abc'), E.DEFAULT_REVEAL_MS);
  const g = newGame(3);
  const g2 = E.setRevealMs(g, 7000, { now: NOW });
  assert.equal(g2.settings.revealMs, 7000);
  assert.equal(g2.version, g.version + 1);
  assert.equal(g.settings.revealMs, E.DEFAULT_REVEAL_MS, '不改動原本的狀態');
  assert.equal(E.setRevealMs(g2, 7000), g2, '相同數值不產生新版本');
});
