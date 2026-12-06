// 需在 Firebase Emulator 中執行：npm run test:emulator
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, cleanupClients, setupGame, act, actionId, adminGet, adminPut, adminState, adminSetState, expectReject, sleep } from './helpers.js';

after(cleanupClients);

const FAST = { revealMs: 2000 }; // 最短的可選展示時間

test('房間：建立、六位數代碼、加入、準備、只有房主能開始', async () => {
  const host = await createClient('host');
  const { roomId } = await host.call('createRoom', { nickname: '<b>阿明</b>', settings: { maxPlayers: 3, mode: 'simple' } });
  assert.match(roomId, /^\d{6}$/);
  const room = await host.read(`rooms/${roomId}`);
  assert.equal(room.hostId, host.uid);
  assert.equal(room.settings.mode, 'simple');
  assert.ok(room.expiresAt - room.createdAt >= 6.9 * 86400000, '預設保留 7 天');
  const me = await host.read(`players/${roomId}/${host.uid}`);
  assert.equal(me.nickname, 'b阿明/b', 'XSS：暱稱中的 < > 被移除');

  const a = await createClient('a');
  const b = await createClient('b');
  await a.call('joinRoom', { roomId, nickname: '小美' });
  await expectReject(b.read(`rooms/${roomId}`), /permission/i); // 非成員無法讀取房間
  await b.call('joinRoom', { roomId, nickname: '小華' });
  const c = await createClient('c');
  await expectReject(c.call('joinRoom', { roomId, nickname: '第四人' }), /房間已滿/);

  await expectReject(a.call('startGame', { roomId }), /只有房主/);
  await expectReject(a.call('updateSettings', { roomId, settings: { mode: 'standard' } }), /只有房主/);
  await expectReject(host.call('startGame', { roomId }), /尚未準備/);
  await a.call('setReady', { roomId, ready: true });
  await b.call('setReady', { roomId, ready: true });
  const { gameId } = await host.call('startGame', { roomId });
  assert.ok(gameId);
  assert.equal((await a.read(`rooms/${roomId}`)).status, 'playing');

  // 遊戲開始後，新玩家不得取得席位
  const late = await createClient('late');
  await expectReject(late.call('joinRoom', { roomId, nickname: '遲到' }), /遊戲進行中/);
  // 同一個身分重新加入不會重複建立席位
  const r = await a.call('joinRoom', { roomId, nickname: '小美' });
  assert.equal(r.rejoined, true);
  assert.equal(Object.keys(await a.read(`players/${roomId}`)).length, 3);
});

test('18. 未授權讀取：其他玩家手牌、後端狀態、存檔、跨房間資料一律拒絕', async () => {
  const { roomId, players } = await setupGame(3, FAST);
  const [p0, p1] = players;
  const mine = await p0.hand(roomId);
  assert.equal(mine.cards.length, 9);
  await expectReject(p0.read(`privateHands/${roomId}/${p1.uid}`), /permission/i);
  await expectReject(p0.read(`privateHands/${roomId}`), /permission/i);
  await expectReject(p0.read(`serverGameState/${roomId}`), /permission/i);
  await expectReject(p0.read(`gameSaves/${roomId}`), /permission/i);
  await expectReject(p0.read(`gameActions/${roomId}`), /permission/i);
  await expectReject(p0.read('rooms'), /permission/i);
  // 寫入保護
  await expectReject(p0.write(`publicGameState/${roomId}/status`, 'finished'), /permission/i);
  await expectReject(p0.write(`serverGameState/${roomId}`, { v: 999 }), /permission/i);
  await expectReject(p0.write(`privateHands/${roomId}/${p0.uid}`, { data: '{}' }), /permission/i);
  await expectReject(p0.write(`rooms/${roomId}/hostId`, p0.uid), /permission/i);
  await expectReject(p0.write(`players/${roomId}/${p0.uid}/seat`, 5), /permission/i);
  await expectReject(p0.write(`presence/${roomId}/${p1.uid}`, { online: false, lastChanged: Date.now() }), /permission/i);
  await expectReject(p0.write(`gameResults/${roomId}/x`, { unitId: p0.uid }), /permission/i);
  // 其他房間的玩家無法讀取
  const other = await setupGame(3, FAST);
  await expectReject(other.host.read(`publicGameState/${roomId}`), /permission/i);
  await expectReject(other.host.read(`players/${roomId}`), /permission/i);
  // 公開狀態不包含任何隱藏牌值
  const pub = await p0.pub(roomId);
  const state = await adminState(roomId);
  const pubJson = JSON.stringify(pub);
  for (const c of Object.values(state.cards)) assert.ok(!pubJson.includes(c.cardId));
  assert.ok(pub.table.every((t) => t.state === 'hidden' && !('value' in t)));
});

test('5. 非當前玩家無法操作；身分取自驗證，不可偽造 playerId', async () => {
  const { roomId, players, byUid } = await setupGame(3, FAST);
  const pub = await players[0].pub(roomId);
  const current = byUid[pub.turn.playerId];
  const other = players.find((p) => p.uid !== current.uid);
  await expectReject(act(other, roomId, { actionType: 'revealTable', slot: 0 }), /還沒輪到你/);
  // 嘗試冒用當前玩家的 playerId
  await expectReject(act(other, roomId, { actionType: 'revealTable', slot: 0, playerId: current.uid }), /還沒輪到你/);
  const r = await act(current, roomId, { actionType: 'revealTable', slot: 0 });
  assert.deepEqual(r.events, ['reveal']);
  const pub2 = await other.pub(roomId);
  assert.equal(pub2.table[0].state, 'revealed');
  assert.equal(typeof pub2.table[0].value, 'number');
});

test('13 & 14. 多玩家同時操作、重複點擊、重複請求、上一局請求', { timeout: 240000 }, async () => {
  const { roomId, players, byUid, gameId } = await setupGame(4, FAST);
  const pub = await players[0].pub(roomId);
  const current = byUid[pub.turn.playerId];
  // 所有玩家同時送出 5 次翻牌（同一版本）
  const attempts = [];
  for (const p of players) {
    for (let i = 0; i < 5; i++) {
      attempts.push(
        p.call('action', { roomId, gameId, turnId: pub.turn.turnId, expectedVersion: pub.version, actionId: actionId(), actionType: 'revealTable', slot: i % 2 }).then(
          () => 'ok',
          (e) => e.message,
        ),
      );
    }
  }
  const results = await Promise.all(attempts);
  assert.equal(results.filter((r) => r === 'ok').length, 1, `只能有一次成功：${JSON.stringify(results)}`);
  const state = await adminState(roomId);
  assert.equal(state.version, pub.version + 1);
  assert.equal(state.turn.revealed.length + (state.lastResult?.revealed.length || 0) >= 1, true);
  const after1 = await current.pub(roomId);

  // 同一個 actionId 重送 → 冪等
  if (after1.turn.playerId === current.uid && after1.status === 'playing') {
    const id = actionId();
    const base = { roomId, gameId, turnId: after1.turn.turnId, expectedVersion: after1.version, actionId: id, actionType: 'revealHand', targetId: current.uid, which: 'max' };
    const [r1, r2] = await Promise.all([current.call('action', base), current.call('action', base).catch((e) => ({ err: e.message }))]);
    const ok = [r1, r2].filter((r) => r && !r.err);
    assert.ok(ok.length >= 1);
    const again = await current.call('action', base).catch((e) => ({ err: e.message }));
    assert.ok(again.duplicate === true || /狀態已更新/.test(again.err || ''), JSON.stringify(again));
    const s2 = await adminState(roomId);
    assert.equal(s2.version, after1.version + 1, '重複請求不得再改變狀態');
  }
  // 上一局的請求
  await expectReject(current.call('action', { roomId, gameId: 'old-game', actionId: actionId(), actionType: 'revealTable', slot: 3 }), /上一局/);
});

test('6/7/8. 伺服器端配對失敗、成功得分、第三張不同', async () => {
  const { roomId, players, byUid } = await setupGame(3, FAST);
  // 佈置：桌面 0、1、2 = 7,7,8；p 為當前玩家
  const s = await adminState(roomId);
  const t = s.table;
  const v = (cid) => s.cards[cid].value;
  // 直接指定桌面牌值：slot0、1、3 = 5，slot2 = 9（測試佈置）
  s.cards[t[0]].value = 5; s.cards[t[1]].value = 5; s.cards[t[3]].value = 5; s.cards[t[2]].value = 9;
  assert.deepEqual([v(t[0]), v(t[1]), v(t[3])], [5, 5, 5]);
  await adminSetState(roomId, s);
  const cur = byUid[s.turn.playerId];

  // 8. 第三張不同
  await act(cur, roomId, { actionType: 'revealTable', slot: 0 });
  await act(cur, roomId, { actionType: 'revealTable', slot: 1 });
  let r = await act(cur, roomId, { actionType: 'revealTable', slot: 2 });
  assert.ok(r.events.includes('fail'));
  let pub = await cur.pub(roomId);
  assert.notEqual(pub.turn.playerId, cur.uid);
  assert.ok(pub.table.every((x) => x.state === 'hidden'), '牌放回並蓋回');
  assert.equal(pub.lastResult.type, 'fail');
  assert.equal(pub.lastResult.revealed.length, 3);

  // 鎖定時間內下一位不能翻
  const nxt = byUid[pub.turn.playerId];
  await expectReject(act(nxt, roomId, { actionType: 'revealTable', slot: 0 }), /展示完畢/);
  await sleep(2100);
  // 6. 兩張不同
  await act(nxt, roomId, { actionType: 'revealTable', slot: 0 });
  r = await act(nxt, roomId, { actionType: 'revealTable', slot: 2 });
  assert.ok(r.events.includes('fail'));
  await sleep(2100);
  // 7. 三張相同 → 得分
  pub = await cur.pub(roomId);
  const third = byUid[pub.turn.playerId];
  await act(third, roomId, { actionType: 'revealTable', slot: 0 });
  await act(third, roomId, { actionType: 'revealTable', slot: 1 });
  r = await act(third, roomId, { actionType: 'revealTable', slot: 3 });
  assert.ok(r.events.includes('trio'));
  pub = await third.pub(roomId);
  assert.deepEqual(pub.trios[third.uid], [5]);
  assert.equal(pub.table[0].state, 'empty');
  assert.equal(pub.table[3].state, 'empty');
  assert.equal(pub.table[2].state, 'hidden', '其餘牌位置不變');
  assert.ok(players.length === 3);
});

test('9. 伺服器端判定數字 7 勝利並寫入結果', async () => {
  const { roomId, byUid, players } = await setupGame(3, { ...FAST, mode: 'standard' });
  const s = await adminState(roomId);
  const cur = s.turn.playerId;
  s.table.slice(0, 3).forEach((cid) => (s.cards[cid].value = 7));
  await adminSetState(roomId, s);
  for (const slot of [0, 1, 2]) await act(byUid[cur], roomId, { actionType: 'revealTable', slot });
  const pub = await players[0].pub(roomId);
  assert.equal(pub.status, 'finished');
  assert.equal(pub.winner.unitId, cur);
  assert.equal(pub.winner.reason, 'seven');
  assert.equal((await players[1].read(`rooms/${roomId}`)).status, 'finished');
  const results = await players[1].read(`gameResults/${roomId}`);
  assert.equal(Object.values(results)[0].unitId, cur);
});

test('15. 斷線暫停、保留翻牌狀態、重新連線自動恢復，不公開離線玩家手牌', async () => {
  const { roomId, players, byUid } = await setupGame(3, FAST);
  const pub = await players[0].pub(roomId);
  const cur = byUid[pub.turn.playerId];
  const other = players.find((p) => p !== cur);
  await act(cur, roomId, { actionType: 'revealTable', slot: 4 });
  await cur.online(roomId, false);
  const r = await other.call('syncPresence', { roomId });
  assert.equal(r.paused, true);
  let p2 = await other.pub(roomId);
  assert.equal(p2.status, 'paused');
  assert.equal(p2.pause.reason, 'disconnect');
  assert.equal(p2.table[4].state, 'revealed', '保留本回合翻牌狀態');
  assert.equal(p2.hands[cur.uid].revealed.length, 0, '不公開離線玩家手牌');
  await expectReject(act(cur, roomId, { actionType: 'revealTable', slot: 5 }), /不是可以翻牌/);
  // 房主不能在玩家離線時直接恢復
  const hostClient = players[0];
  if (hostClient !== cur) await expectReject(hostClient.call('resume', { roomId }), /仍離線/);
  await cur.online(roomId, true);
  const r2 = await cur.call('syncPresence', { roomId });
  assert.equal(r2.resumed, true);
  p2 = await other.pub(roomId);
  assert.equal(p2.status, 'playing');
  assert.equal(p2.turn.revealed.length, 1);
  await act(cur, roomId, { actionType: 'revealTable', slot: 5 });
});

test('座位恢復：匿名身分遺失後以權杖或一次性恢復碼取回，暱稱無法冒領', async () => {
  const { roomId, players } = await setupGame(3, FAST);
  const victim = players[1];
  const before = await victim.hand(roomId);
  // 新身分（模擬清除瀏覽器資料）只憑暱稱 → 無法取得座位
  const fresh = await createClient('fresh');
  await expectReject(fresh.call('joinRoom', { roomId, nickname: victim.label === 'p1' ? '玩家1' : 'x' }), /遊戲進行中/);
  await expectReject(fresh.call('claimSeat', { roomId, seatToken: 'x'.repeat(24) }), /無效/);
  // 以權杖取回
  const r = await fresh.call('claimSeat', { roomId, seatToken: victim.seatToken });
  assert.equal(r.recovered, true);
  const after = await fresh.hand(roomId);
  assert.deepEqual(after.cards.map((c) => c.value), before.cards.map((c) => c.value));
  await expectReject(victim.read(`publicGameState/${roomId}`), /permission/i);
  // 舊權杖失效（一次性）
  const thief = await createClient('thief');
  await expectReject(thief.call('claimSeat', { roomId, seatToken: victim.seatToken }), /無效/);
  // 防作弊：房主不能替在線玩家發恢復碼（否則可接管對方座位偷看手牌）
  await players[2].online(roomId, true);
  await expectReject(players[0].call('issueRecoveryCode', { roomId, targetUid: players[2].uid }), /在線/);
  // 玩家離線後，房主發出一次性恢復碼
  await players[2].online(roomId, false);
  const { code } = await players[0].call('issueRecoveryCode', { roomId, targetUid: players[2].uid });
  assert.match(code, /^[A-Z2-9]{8}$/);
  const fresh2 = await createClient('fresh2');
  await fresh2.call('claimSeat', { roomId, code });
  const fresh3 = await createClient('fresh3');
  await expectReject(fresh3.call('claimSeat', { roomId, code }), /無效/);
  const st = await adminState(roomId);
  assert.ok(st.players.some((p) => p.id === fresh2.uid));
  assert.ok(!st.players.some((p) => p.id === players[2].uid));
  await expectReject(players[2].call('issueRecoveryCode', { roomId, targetUid: players[0].uid }), /成員|房主/);
});

test('16. 自動存檔、手動存檔與恢復', async () => {
  const { roomId, players, byUid } = await setupGame(3, FAST);
  const host = players[0];
  const auto = await adminGet(`gameSaves/${roomId}/autosave`);
  assert.equal(auto.kind, 'auto');
  const { saveId } = await host.call('saveGame', { roomId });
  await expectReject(players[1].call('saveGame', { roomId }), /只有房主/);
  const saved = await adminState(roomId);
  const pub = await host.pub(roomId);
  await act(byUid[pub.turn.playerId], roomId, { actionType: 'revealTable', slot: 0 });
  await act(byUid[pub.turn.playerId], roomId, { actionType: 'revealTable', slot: 1 }).catch(() => {});
  const autosave2 = await adminGet(`gameSaves/${roomId}/autosave`);
  assert.ok(autosave2.version > auto.version, '每次操作後自動存檔');
  const { saves } = await host.call('listSaves', { roomId });
  assert.ok(saves.some((s) => s.saveId === saveId));
  assert.ok(saves.every((s) => !('data' in s)), '列表不回傳牌面');
  await expectReject(host.call('restoreSave', { roomId, saveId }), /先暫停/);
  await host.call('pause', { roomId });
  const r = await host.call('restoreSave', { roomId, saveId });
  const restored = await adminState(roomId);
  assert.ok(r.version > saved.version);
  assert.deepEqual(restored.hands, saved.hands);
  assert.deepEqual(restored.table, saved.table);
  assert.equal(restored.status, 'paused');
  assert.equal(restored.pause.reason, 'restored');
  await host.call('resume', { roomId });
  assert.equal((await host.pub(roomId)).status, 'playing');
});

test('17. 重新開局需全員同意；返回大廳；重設房間', async () => {
  const { roomId, players, gameId } = await setupGame(3, FAST);
  const [host, a, b] = players;
  await expectReject(a.call('propose', { roomId, kind: 'restart' }), /只有房主/);
  const v = await host.call('propose', { roomId, kind: 'restart' });
  assert.equal(v.pending, true);
  const room = await a.read(`rooms/${roomId}`);
  assert.equal(room.vote.kind, 'restart');
  await a.call('vote', { roomId, voteId: room.vote.id, agree: true });
  assert.equal((await a.read(`rooms/${roomId}`)).gameId, gameId, '尚未全員同意');
  const done = await b.call('vote', { roomId, voteId: room.vote.id, agree: true });
  assert.equal(done.executed, true);
  const room2 = await a.read(`rooms/${roomId}`);
  assert.notEqual(room2.gameId, gameId, '產生新的 gameId');
  const pub = await a.pub(roomId);
  assert.ok(Object.values(pub.trios).every((t) => !t || t.length === 0));
  // 舊局請求被拒
  await expectReject(a.call('action', { roomId, gameId, actionId: actionId(), actionType: 'revealTable', slot: 0 }), /上一局/);

  // 有人反對 → 取消
  await host.call('propose', { roomId, kind: 'lobby' });
  const vote2 = (await a.read(`rooms/${roomId}`)).vote;
  const rej = await a.call('vote', { roomId, voteId: vote2.id, agree: false });
  assert.equal(rej.rejected, true);
  assert.equal((await a.read(`rooms/${roomId}`)).status, 'playing');

  // 離線玩家不需投票：b 離線後，房主可結束本局
  await b.online(roomId, false);
  await host.call('propose', { roomId, kind: 'lobby' });
  const vote3 = (await a.read(`rooms/${roomId}`)).vote;
  assert.ok(!vote3.required[b.uid]);
  await a.call('vote', { roomId, voteId: vote3.id, agree: true });
  const lobby = await a.read(`rooms/${roomId}`);
  assert.equal(lobby.status, 'lobby');
  assert.equal(await a.read(`publicGameState/${roomId}`), null);
  assert.equal((await a.read(`players/${roomId}/${a.uid}`)).ready, false, '需要重新準備');
  // 大廳中可修改設定
  await host.call('updateSettings', { roomId, settings: { mode: 'simple', maxPlayers: 5 } });
  assert.equal((await a.read(`rooms/${roomId}`)).settings.mode, 'simple');
  // 重設房間：不在遊戲中 → 立即執行，保留代碼與名單、設定回預設
  const rs = await host.call('propose', { roomId, kind: 'reset' });
  assert.equal(rs.executed, true);
  const reset = await a.read(`rooms/${roomId}`);
  assert.equal(reset.roomId, roomId);
  assert.equal(reset.settings.mode, 'standard');
  assert.equal(Object.keys(await a.read(`players/${roomId}`)).length, 3);
});

test('19. 房主離線超過寬限時間，自動移交給在線玩家', async () => {
  const { roomId, players } = await setupGame(3, FAST);
  const [host, a] = players;
  await host.online(roomId, false);
  let r = await a.call('syncPresence', { roomId });
  assert.equal(r.hostChanged, false, '寬限時間內不移交');
  await sleep(1800); // 模擬器 HOST_GRACE_MS=1500
  r = await a.call('syncPresence', { roomId });
  assert.equal(r.hostChanged, a.uid);
  assert.equal((await a.read(`rooms/${roomId}`)).hostId, a.uid);
  await expectReject(host.call('pause', { roomId }), /只有房主/);
  await a.call('pause', { roomId });
});

test('12. 團隊模式（伺服器）：秘密同步交換', async () => {
  const { roomId, players } = await setupGame(4, { ...FAST, teamMode: true, maxPlayers: 4 });
  const pub = await players[0].pub(roomId);
  assert.equal(pub.status, 'swap');
  assert.equal(pub.table.length, 0);
  assert.deepEqual(pub.players.map((p) => p.teamId), ['T1', 'T2', 'T1', 'T2']);
  const hands = await Promise.all(players.map((p) => p.hand(roomId)));
  await Promise.all(players.map((p, i) => p.call('action', { roomId, gameId: pub.gameId, actionId: actionId(), actionType: 'swapChoice', cardId: i === 1 ? null : hands[i].cards[0].cardId })));
  const pub2 = await players[0].pub(roomId);
  assert.equal(pub2.status, 'playing');
  assert.deepEqual(pub2.lastSwap.swappedTeams, ['T1']);
  const h0 = await players[0].hand(roomId);
  assert.ok(h0.cards.some((c) => c.cardId === hands[2].cards[0].cardId), '收到隊友的牌');
  // 交換選擇不會出現在公開狀態
  assert.ok(!JSON.stringify(pub2).includes(hands[0].cards[0].cardId));
});

test('速率限制：建立房間與暴力猜測房間代碼', async () => {
  const c = await createClient('spam');
  for (let i = 0; i < 5; i++) await c.call('createRoom', { nickname: '洗版' });
  await expectReject(c.call('createRoom', { nickname: '洗版' }), /太頻繁/);
  const g = await createClient('guess');
  let blocked = false;
  for (let i = 0; i < 20; i++) {
    try {
      await g.call('joinRoom', { roomId: String(100000 + i), nickname: '猜' });
    } catch (e) {
      if (/太頻繁/.test(e.message)) { blocked = true; break; }
    }
  }
  assert.ok(blocked, '連續猜錯代碼後被封鎖');
});

test('保存期限：最後一次活動後 7 天才過期（有人在玩就自動延長）', async () => {
  const host = await createClient('keep');
  const { roomId } = await host.call('createRoom', { nickname: '房主', avatar: 'fox', settings: { maxPlayers: 3 } });
  const room0 = await adminGet(`rooms/${roomId}`);
  assert.ok(room0.expiresAt > Date.now() + 6.9 * 86400000, '新房間保存 7 天');
  // 模擬房間快到期（剩 1 小時）→ 有人操作後延長回 7 天
  await adminPut(`rooms/${roomId}/expiresAt`, Date.now() + 3600000);
  await host.call('setReady', { roomId, ready: true });
  const room1 = await adminGet(`rooms/${roomId}`);
  assert.ok(room1.expiresAt > Date.now() + 6.9 * 86400000, '活動後延長為 7 天');
  assert.ok(room1.lastActiveAt > Date.now() - 60000);
  // 一天內重複操作不會一直寫入
  await host.call('setReady', { roomId, ready: true });
  const room2 = await adminGet(`rooms/${roomId}`);
  assert.equal(room2.expiresAt, room1.expiresAt);
});

test('翻牌展示時間：房主遊戲中可以改，其他玩家不行，下一次翻牌就套用', async () => {
  const { roomId, players, byUid } = await setupGame(3, FAST);
  const host = players[0];
  const guest = players[1];
  await expectReject(guest.call('setRevealMs', { roomId, revealMs: 7000 }), /房主/);
  const r = await host.call('setRevealMs', { roomId, revealMs: 7000 });
  assert.equal(r.revealMs, 7000);
  assert.equal((await host.read(`rooms/${roomId}/settings`)).revealMs, 7000);
  let pub = await host.pub(roomId);
  assert.equal(pub.settings.revealMs, 7000);
  // 不在選項裡的數值會對齊到最接近的選項
  assert.equal((await host.call('setRevealMs', { roomId, revealMs: 99999 })).revealMs, 10000);
  await host.call('setRevealMs', { roomId, revealMs: 5000 });
  // 翻兩張不同的牌 → 鎖定時間約 5 秒
  const st = await adminState(roomId);
  assert.equal(st.settings.revealMs, 5000);
  st.cards[st.table[0]].value = 5;
  st.cards[st.table[1]].value = 9;
  await adminSetState(roomId, st);
  const cur = byUid[st.turn.playerId];
  await act(cur, roomId, { actionType: 'revealTable', slot: 0 });
  const t0 = Date.now();
  await act(cur, roomId, { actionType: 'revealTable', slot: 1 });
  const lock = (await adminState(roomId)).lockedUntil - t0;
  assert.ok(lock > 4000 && lock <= 5500, `鎖定時間應約 5 秒，實際 ${lock}ms`);
});

test('電腦玩家（伺服器）：建立房間時加入電腦、房主管理強度、電腦自動出牌直到分出勝負', { timeout: 240000 }, async () => {
  const host = await createClient('host');
  const { roomId } = await host.call('createRoom', { nickname: '房主', settings: { maxPlayers: 3, ...FAST }, bots: [{ level: 'expert' }, { level: '亂寫' }] });
  let players = await host.read(`players/${roomId}`);
  const bots = Object.values(players).filter((p) => p.isBot);
  assert.equal(bots.length, 2);
  assert.ok(bots.every((b) => b.uid.startsWith('bot_') && b.ready === true));
  assert.deepEqual(bots.map((b) => b.level).sort(), ['expert', 'normal'], '不合法的強度會變成普通');

  // 房間已滿（1 真人 + 2 電腦）；移除一隻電腦後朋友才能加入
  const friend = await createClient('friend');
  await expectReject(friend.call('joinRoom', { roomId, nickname: '朋友' }), /房間已滿/);
  const easyBot = bots.find((b) => b.level === 'normal');
  await host.call('removeBot', { roomId, botId: easyBot.uid });
  await friend.call('joinRoom', { roomId, nickname: '朋友' });
  // 只有房主能管理電腦
  await expectReject(friend.call('addBot', { roomId, level: 'hard' }), /只有房主/);
  const expertBot = bots.find((b) => b.level === 'expert');
  await expectReject(friend.call('setBotLevel', { roomId, botId: expertBot.uid, level: 'easy' }), /只有房主/);
  await expectReject(host.call('removeBot', { roomId, botId: friend.uid }), /找不到這隻電腦/);
  // 人滿時加入電腦會自動把上限加 1
  const { botId } = await host.call('addBot', { roomId, level: 'hard' });
  assert.equal((await host.read(`rooms/${roomId}/settings/maxPlayers`)), 4);
  await host.call('setBotLevel', { roomId, botId: expertBot.uid, level: 'hard' });
  players = await host.read(`players/${roomId}`);
  assert.equal(players[expertBot.uid].level, 'hard');
  assert.equal(players[botId].level, 'hard');
  await expectReject(host.call('issueRecoveryCode', { roomId, targetUid: botId }), /請選擇要恢復座位的玩家/);

  await Promise.all([host.online(roomId), friend.online(roomId)]);
  await friend.call('setReady', { roomId, ready: true });
  await host.call('startGame', { roomId });
  await expectReject(host.call('setBotLevel', { roomId, botId, level: 'easy' }), /遊戲開始後/);
  // 電腦的手牌只有後端知道
  await expectReject(friend.read(`privateHands/${roomId}/${botId}`), /permission/i);
  assert.ok((await adminGet(`serverGameState/${roomId}`)).botMem, '電腦記憶存在後端狀態');

  // 一直玩到結束：真人隨便翻，電腦由伺服器出牌
  const humans = { [host.uid]: host, [friend.uid]: friend };
  let botMoves = 0;
  let waited = false;
  const deadline = Date.now() + 200000;
  let pub = await host.pub(roomId);
  while (pub.status !== 'finished' && Date.now() < deadline) {
    if (pub.status === 'playing' && humans[pub.turn.playerId]) {
      const r = await host.call('botStep', { roomId });
      assert.ok(r.idle, '不是電腦的回合時 botStep 不做事');
      const c = humans[pub.turn.playerId];
      const wait = (pub.lockedUntil || 0) - Date.now();
      if (wait > 0) await sleep(wait + 50);
      const slot = pub.table.find((t) => t.state === 'hidden');
      try {
        await act(c, roomId, slot ? { actionType: 'revealTable', slot: slot.slot } : { actionType: 'revealHand', targetId: c.uid, which: 'min' });
      } catch (e) {
        if (!/LOCKED|STALE|請稍候|版本|aborted|409/.test(`${e.message} ${e.details?.engineCode}`)) throw e;
      }
    } else if (pub.status === 'playing') {
      const r = await friend.call('botStep', { roomId });
      if (r.waitMs) {
        waited = true;
        await sleep(Math.min(r.waitMs, 3000) + 30);
      } else if (r.version) botMoves++;
    } else {
      await sleep(300);
    }
    pub = await host.pub(roomId);
  }
  assert.equal(pub.status, 'finished', '應該在時間內分出勝負');
  assert.ok(botMoves >= 3, `電腦有出牌（${botMoves} 步）`);
  assert.ok(waited, '電腦有思考時間，不會瞬間連翻');
  assert.equal((await host.read(`rooms/${roomId}/status`)), 'finished');
});
