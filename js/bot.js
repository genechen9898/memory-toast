/**
 * 單機練習模式的電腦玩家。
 *
 * 公平性：電腦玩家只接收「公開狀態 (toPublicState)」與「自己的手牌 (toPrivateHand)」，
 * 以及自己觀察到的翻牌歷史記憶。函式簽名中不存在完整遊戲狀態，因此無法偷看他人手牌。
 *
 * 難度：
 *   easy   — 記憶容易遺忘，且常常隨機翻牌。
 *   normal — 記住看過的牌，優先挑選已知位置最多的數字。
 */

export function createBotMemory() {
  return {
    table: {}, // slot -> value
    handExt: {}, // playerId -> { min?: value, max?: value, count }
    lastSeen: '', // 最後處理過的 turnId + revealed 長度 / lastResult 識別
  };
}

/** 從公開狀態更新記憶（每次狀態變化時呼叫） */
export function observe(memory, pub) {
  // 手牌數改變 → 該玩家最大/最小牌的記憶失效
  for (const [pid, h] of Object.entries(pub.hands)) {
    const m = memory.handExt[pid];
    if (m && m.count !== h.count) delete memory.handExt[pid];
  }
  // 桌面已清空的位置
  pub.table.forEach((t) => {
    if (t.state === 'empty') delete memory.table[t.slot];
  });
  const learn = (list) => {
    for (const r of list) {
      if (r.source.type === 'table') {
        memory.table[r.source.slot] = r.value;
      } else {
        const pid = r.source.playerId;
        const h = pub.hands[pid];
        if (!h) continue;
        const m = (memory.handExt[pid] ||= { count: h.count });
        // 只記住「第一次」從該端翻出的牌（之後同回合翻的是第二小/第二大）
        if (m[r.source.which] == null) m[r.source.which] = r.value;
      }
    }
  };
  if (pub.lastResult && pub.lastResult.type === 'fail') learn(pub.lastResult.revealed);
  if (pub.turn) learn(pub.turn.revealed);
  // 成功配對的牌已移除：清掉相關記憶
  if (pub.lastResult && pub.lastResult.type === 'success') {
    for (const [slot, v] of Object.entries(memory.table)) if (v === pub.lastResult.value) delete memory.table[slot];
  }
}

function recall(memory, difficulty, rand) {
  // 簡單難度：每次決策有 45% 機率忘記某筆記憶
  const forget = difficulty === 'easy' ? 0.45 : 0.05;
  const table = {};
  for (const [s, v] of Object.entries(memory.table)) if (rand() >= forget) table[s] = v;
  const handExt = {};
  for (const [pid, m] of Object.entries(memory.handExt)) {
    const o = {};
    if (m.min != null && rand() >= forget) o.min = m.min;
    if (m.max != null && rand() >= forget) o.max = m.max;
    handExt[pid] = o;
  }
  return { table, handExt };
}

/**
 * 決定下一個翻牌動作。
 * @param {{pub:object, hand:object, me:string}} view
 * @returns {{actionType:'revealTable', slot:number}|{actionType:'revealHand', targetId:string, which:'min'|'max'}}
 */
export function chooseAction(view, memory, difficulty = 'normal', rand = Math.random) {
  const { pub, hand, me } = view;
  const legal = legalMoves(pub);
  if (!legal.length) return null;
  const pickRandom = () => legal[Math.floor(rand() * legal.length)];
  if (difficulty === 'easy' && rand() < 0.35) return pickRandom();

  const mem = recall(memory, difficulty, rand);
  const revealed = pub.turn.revealed;
  const usedSources = new Set(revealed.filter((r) => r.source.type === 'hand').map((r) => `${r.source.playerId}:${r.source.which}`));

  // 自己還沒翻開的手牌（自己完全知道）
  const myHidden = hand.cards.filter((c) => !c.revealed).map((c) => c.value);

  /** 已知能翻出 value 的動作（依可信度排序） */
  const knownMovesFor = (value) => {
    const moves = [];
    if (myHidden.length && myHidden[0] === value) moves.push({ actionType: 'revealHand', targetId: me, which: 'min', copies: myHidden.filter((v) => v === value).length });
    else if (myHidden.length && myHidden[myHidden.length - 1] === value) moves.push({ actionType: 'revealHand', targetId: me, which: 'max', copies: myHidden.filter((v) => v === value).length });
    for (const [slot, v] of Object.entries(mem.table)) {
      const t = pub.table[slot];
      if (v === value && t && t.state === 'hidden') moves.push({ actionType: 'revealTable', slot: Number(slot), copies: 1 });
    }
    for (const [pid, m] of Object.entries(mem.handExt)) {
      if (pid === me) continue;
      for (const which of ['min', 'max']) {
        if (m[which] === value && !usedSources.has(`${pid}:${which}`) && pub.hands[pid]?.hiddenCount > 0) {
          moves.push({ actionType: 'revealHand', targetId: pid, which, copies: 1 });
        }
      }
    }
    return moves;
  };

  if (revealed.length === 0) {
    // 第一張：挑已知位置最多的數字
    let best = null;
    for (let v = 1; v <= 12; v++) {
      const moves = knownMovesFor(v);
      const total = moves.reduce((s, m) => s + m.copies, 0);
      // 數字 7 有立即勝利的價值，稍微加權
      const score = total + (v === 7 ? 0.5 : 0);
      if (moves.length && (!best || score > best.score)) best = { score, total, move: moves[0] };
    }
    if (best && best.total >= 2) return strip(best.move);
    // 沒有把握：翻自己重複較多的一端，否則翻未知的桌面牌
    if (myHidden.length) {
      const minCopies = myHidden.filter((v) => v === myHidden[0]).length;
      const maxCopies = myHidden.filter((v) => v === myHidden[myHidden.length - 1]).length;
      if (Math.max(minCopies, maxCopies) >= 2) return { actionType: 'revealHand', targetId: me, which: minCopies >= maxCopies ? 'min' : 'max' };
    }
    const unknownSlots = pub.table.filter((t) => t.state === 'hidden' && mem.table[t.slot] == null);
    if (unknownSlots.length) return { actionType: 'revealTable', slot: unknownSlots[Math.floor(rand() * unknownSlots.length)].slot };
    if (myHidden.length) return { actionType: 'revealHand', targetId: me, which: rand() < 0.5 ? 'min' : 'max' };
    return pickRandom();
  }

  // 第二、三張：找同數字
  const target = revealed[0].value;
  const known = knownMovesFor(target);
  if (known.length) return strip(known[0]);
  // 猜測：小數字問最小牌、大數字問最大牌
  const which = target <= 6 ? 'min' : 'max';
  const unknownSlots = pub.table.filter((t) => t.state === 'hidden' && mem.table[t.slot] == null);
  const others = pub.players.map((p) => p.id).filter((pid) => pid !== me && pub.hands[pid].hiddenCount > 0 && !usedSources.has(`${pid}:${which}`));
  // 若某玩家已知的該端數字比目標更「遠」，代表不可能是目標，排除
  const plausible = others.filter((pid) => {
    const m = mem.handExt[pid];
    if (!m) return true;
    if (which === 'min' && m.min != null) return m.min <= target;
    if (which === 'max' && m.max != null) return m.max >= target;
    return true;
  });
  if (plausible.length && (rand() < 0.6 || !unknownSlots.length)) {
    return { actionType: 'revealHand', targetId: plausible[Math.floor(rand() * plausible.length)], which };
  }
  if (unknownSlots.length) return { actionType: 'revealTable', slot: unknownSlots[Math.floor(rand() * unknownSlots.length)].slot };
  return pickRandom();
}

function strip(m) {
  const { copies, ...rest } = m;
  return rest;
}

/** 列出所有合法動作（只依公開資訊即可判斷） */
export function legalMoves(pub) {
  const out = [];
  for (const t of pub.table) if (t.state === 'hidden') out.push({ actionType: 'revealTable', slot: t.slot });
  for (const p of pub.players) {
    if (pub.hands[p.id].hiddenCount > 0) {
      out.push({ actionType: 'revealHand', targetId: p.id, which: 'min' });
      out.push({ actionType: 'revealHand', targetId: p.id, which: 'max' });
    }
  }
  return out;
}

/** 團隊模式交換：給隊友一張自己只有一張的牌（最難湊齊的牌），或不交換 */
export function chooseSwap(view, difficulty = 'normal', rand = Math.random) {
  const cards = view.hand.cards;
  if (!cards.length) return null;
  if (difficulty === 'easy' && rand() < 0.5) return null;
  const counts = {};
  for (const c of cards) counts[c.value] = (counts[c.value] || 0) + 1;
  const singles = cards.filter((c) => counts[c.value] === 1);
  if (!singles.length) return null;
  return singles[Math.floor(rand() * singles.length)].cardId;
}
