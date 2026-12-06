/**
 * 單機練習模式的電腦玩家。
 *
 * 公平性：電腦玩家只接收「公開狀態 (toPublicState)」與「自己的手牌 (toPrivateHand)」，
 * 以及自己觀察到的翻牌歷史記憶。函式簽名中不存在完整遊戲狀態，因此無法偷看他人手牌。
 *
 * 難度：
 *   easy   — 記憶容易遺忘，且常常隨機翻牌。
 *   normal — 記住看過的牌，優先挑選已知位置最多的數字。
 *   hard   — 強：完全不忘記；記得每位玩家手牌「第幾小／第幾大」是什麼，會連翻同一端；
 *            會算每個數字還剩幾張沒出現，優先做能直接獲勝的三明治。
 *   expert — 超強：再加上機率計算（含手牌上下界推理），比較「先翻已知牌」與「先探索未知牌」的
 *            成功期望值；也會搶走對手獲勝需要的數字。
 * 所有難度都一樣公平：只用公開資訊、自己的手牌，與自己親眼看過的翻牌。
 */

export const LEVELS = Object.freeze(['easy', 'normal', 'hard', 'expert']);
export const LEVEL_LABELS = Object.freeze({ easy: '簡單', normal: '普通', hard: '強', expert: '超強' });
export const cleanLevel = (l) => (LEVELS.includes(l) ? l : 'normal');

export function createBotMemory() {
  return {
    table: {}, // slot -> value
    handExt: {}, // playerId -> { min?: value, max?: value, count }
    lastSeen: '', // 最後處理過的 turnId + revealed 長度 / lastResult 識別
    // 強／超強用：每位玩家「排序後第 i 張」是什麼（手牌永遠由小到大排序）
    hands: {}, // playerId -> { count, known: { index: value } }
    doneSuccess: '', // 已處理過的成功回合（turnId）
    swapKey: '',
  };
}

/** 從公開狀態更新記憶（每次狀態變化時呼叫） */
export function observe(memory, pub) {
  observeHands(memory, pub);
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
  if (difficulty === 'hard' || difficulty === 'expert') return strongAction(view, memory, difficulty, rand, legal);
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

// ---------------------------------------------------------------------------
// 強／超強：精確的手牌位置記憶
// ---------------------------------------------------------------------------

function observeHands(memory, pub) {
  memory.hands ||= {};
  // 團隊交換會改變手牌內容：全部重新觀察
  const swapKey = pub.lastSwap ? String(pub.lastSwap.at) : '';
  if (swapKey !== (memory.swapKey || '')) {
    memory.swapKey = swapKey;
    memory.hands = {};
  }
  const lr = pub.lastResult;
  // 成功配對：被拿走的是兩端的牌，其餘牌的位置跟著平移
  if (lr && lr.type === 'success' && memory.doneSuccess !== lr.turnId) {
    memory.doneSuccess = lr.turnId;
    const removed = {};
    for (const r of lr.revealed) {
      if (r.source.type !== 'hand') continue;
      const x = (removed[r.source.playerId] ||= { min: 0, max: 0 });
      x[r.source.which]++;
    }
    for (const [pid, x] of Object.entries(removed)) {
      const k = memory.hands[pid];
      const h = pub.hands[pid];
      if (!k || !h || k.count - x.min - x.max !== h.count) {
        delete memory.hands[pid];
        continue;
      }
      const known = {};
      for (const [i, v] of Object.entries(k.known)) {
        const idx = Number(i);
        if (idx < x.min || idx >= k.count - x.max) continue;
        known[idx - x.min] = v;
      }
      memory.hands[pid] = { count: h.count, known };
    }
  }
  for (const [pid, h] of Object.entries(pub.hands)) {
    let k = memory.hands[pid];
    if (!k || k.count !== h.count) k = memory.hands[pid] = { count: h.count, known: {} };
    for (const r of h.revealed) k.known[r.index] = r.value;
  }
  // 失敗回合的牌已蓋回，但 lastResult 仍列出來源位置
  if (lr && lr.type === 'fail') {
    for (const r of lr.revealed) {
      if (r.source.type !== 'hand') continue;
      const k = memory.hands[r.source.playerId];
      if (k && Number.isInteger(r.source.index)) k.known[r.source.index] = r.value;
    }
  }
}

const VALS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const isChainPair = (a, b) => a + b === 7 || Math.abs(a - b) === 7;

/** 這個數字做成三明治後，這個單位會不會直接獲勝 */
function winsWith(trios, v, mode) {
  if (v === 7) return true;
  if (mode === 'simple') return trios.length >= 2;
  return trios.some((t) => isChainPair(t, v));
}

function strongAction(view, memory, level, rand, legal) {
  const { pub, hand, me } = view;
  const expert = level === 'expert';
  const revealed = pub.turn.revealed;
  const myUnit = pub.teamMode ? pub.players.find((p) => p.id === me)?.teamId : me;

  // ---- 剩餘張數：3 張 − 已做成三明治 − 我已知道位置的牌
  const rem = Object.fromEntries(VALS.map((v) => [v, 3]));
  for (const list of Object.values(pub.trios || {})) for (const v of list) rem[v] -= 3;
  for (const c of hand.cards) rem[c.value]--;
  const tableKnown = {};
  for (const t of pub.table) {
    if (t.state === 'revealed') {
      tableKnown[t.slot] = t.value;
      rem[t.value]--;
    } else if (t.state === 'hidden' && memory.table[t.slot] != null) {
      tableKnown[t.slot] = memory.table[t.slot];
      rem[memory.table[t.slot]]--;
    }
  }
  // 其他玩家：每個位置的值（已知或 null）
  const others = {};
  for (const p of pub.players) {
    if (p.id === me) continue;
    const h = pub.hands[p.id];
    const k = memory.hands?.[p.id];
    const vals = Array.from({ length: h.count }, (_, i) => (k && k.count === h.count && k.known[i] != null ? k.known[i] : null));
    for (const r of h.revealed) vals[r.index] = r.value;
    const revealedIdx = new Set(h.revealed.map((r) => r.index));
    for (const v of vals) if (v != null) rem[v]--;
    others[p.id] = { vals, revealedIdx };
  }
  for (const v of VALS) rem[v] = Math.max(0, rem[v]);
  const remTotal = VALS.reduce((n, v) => n + rem[v], 0);

  /** 某個未知位置是 v 的機率（用左右已知牌當上下界） */
  const probAt = (vals, i, v) => {
    let lo = 1;
    let hi = 12;
    for (let j = i - 1; j >= 0; j--) if (vals[j] != null) { lo = vals[j]; break; }
    for (let j = i + 1; j < vals.length; j++) if (vals[j] != null) { hi = vals[j]; break; }
    if (v < lo || v > hi) return 0;
    let tot = 0;
    for (let u = lo; u <= hi; u++) tot += rem[u];
    return tot ? rem[v] / tot : 0;
  };
  const pTable = (v) => (remTotal ? rem[v] / remTotal : 0);

  // ---- 每個「來源」接下來會翻出什麼：自己的兩端、其他人的兩端、桌面
  const myHidden = hand.cards.filter((c) => !c.revealed).map((c) => c.value);
  function sideSeq(pid, which) {
    // 回傳此端由外往內的 [值或 null, 機率函式]
    if (pid === me) return (which === 'min' ? myHidden : [...myHidden].reverse()).map((v) => ({ v }));
    const o = others[pid];
    const idx = o.vals.map((_, i) => i).filter((i) => !o.revealedIdx.has(i));
    if (which === 'max') idx.reverse();
    return idx.map((i) => ({ v: o.vals[i], i, vals: o.vals }));
  }
  const unknownSlots = pub.table.filter((t) => t.state === 'hidden' && tableKnown[t.slot] == null).map((t) => t.slot);

  /** 要再翻 need 張 v：確定能翻到的來源數，與猜測的最佳機率 */
  function planFor(v, need) {
    const certain = [];
    const guesses = [];
    const seen = new Set();
    // 自己的手牌：兩端連續的 v（全部同一數字時不重複計算）
    if (myHidden.length) {
      const a = myHidden.findIndex((x) => x !== v);
      const fromMin = a < 0 ? myHidden.length : a;
      const b = [...myHidden].reverse().findIndex((x) => x !== v);
      const fromMax = b < 0 ? myHidden.length : b;
      const total = Math.min(fromMin + fromMax, myHidden.filter((x) => x === v).length);
      for (let k = 0; k < total; k++) certain.push({ actionType: 'revealHand', targetId: me, which: k < fromMin ? 'min' : 'max' });
    }
    // 其他玩家：從兩端往內，已知是 v 的連續牌；遇到未知就是一個猜測點
    for (const p of pub.players) {
      if (p.id === me || pub.hands[p.id].hiddenCount <= 0) continue;
      for (const which of ['min', 'max']) {
        for (const x of sideSeq(p.id, which)) {
          const key = `${p.id}:${x.i}`;
          if (seen.has(key)) break;
          if (x.v === v) {
            seen.add(key);
            certain.push({ actionType: 'revealHand', targetId: p.id, which });
            continue;
          }
          if (x.v == null) {
            const pr = probAt(x.vals, x.i, v);
            if (pr > 0) guesses.push({ move: { actionType: 'revealHand', targetId: p.id, which }, p: pr });
          }
          break;
        }
      }
    }
    for (const [slot, val] of Object.entries(tableKnown)) {
      if (val === v && pub.table[slot].state === 'hidden') certain.push({ actionType: 'revealTable', slot: Number(slot) });
    }
    const pt = pTable(v);
    if (unknownSlots.length && pt > 0) {
      // 選一張未知桌牌（超強：隨機挑，避免被讀出規律）
      const slot = unknownSlots[Math.floor(rand() * unknownSlots.length)];
      for (let k = 0; k < Math.min(need, unknownSlots.length); k++) guesses.push({ move: { actionType: 'revealTable', slot }, p: pt });
    }
    guesses.sort((a, b) => b.p - a.p);
    const missing = Math.max(0, need - certain.length);
    let prob = 1;
    for (let k = 0; k < missing; k++) prob *= guesses[k] ? guesses[k].p : 0;
    return { certain, guesses, prob, next: certain[0] || guesses[0]?.move || null };
  }

  const ownTrios = pub.trios?.[myUnit] || [];
  // 對手快要贏需要的數字（超強會搶）
  const danger = new Set();
  if (expert) {
    for (const [unit, list] of Object.entries(pub.trios || {})) {
      if (String(unit) === String(myUnit)) continue;
      for (const v of VALS) if (winsWith(list, v, pub.mode)) danger.add(v);
    }
  }
  const valueOf = (v) => (winsWith(ownTrios, v, pub.mode) ? (expert ? 12 : 3) : 1) + (danger.has(v) ? 0.6 : 0);

  if (revealed.length > 0) {
    const v = revealed[0].value;
    const need = 3 - revealed.length;
    const plan = planFor(v, need);
    // 超強：還缺牌要靠猜時，先猜再翻確定的牌（猜錯時少洩漏自己知道的位置）
    if (expert && plan.certain.length < need && plan.guesses.length) return plan.guesses[0].move;
    if (plan.next) return plan.next;
    // 已經不可能成功：翻一張未知桌牌，至少多學一張
    if (unknownSlots.length) return { actionType: 'revealTable', slot: unknownSlots[Math.floor(rand() * unknownSlots.length)] };
    return legal[Math.floor(rand() * legal.length)];
  }

  // ---- 第一張：比較每個數字的成功機率 × 價值
  let best = null;
  for (const v of VALS) {
    const plan = planFor(v, 3);
    if (!plan.certain.length) continue; // 第一張要翻「已知是 v」的牌
    const score = plan.prob * valueOf(v);
    if (!best || score > best.score || (score === best.score && plan.certain.length > best.plan.certain.length)) best = { v, plan, score };
  }
  if (best && best.plan.prob >= 0.999) return best.plan.certain[0];

  // 探索：先翻一張未知牌，再依翻出的數字接著找
  let explore = null;
  if (expert) {
    // 超強：桌上的未知牌與其他玩家兩端的未知牌都算期望值，挑最好的那一個
    const cands = [];
    if (unknownSlots.length) cands.push({ dist: (v) => pTable(v), move: { actionType: 'revealTable', slot: unknownSlots[Math.floor(rand() * unknownSlots.length)] } });
    for (const p of pub.players) {
      if (p.id === me || pub.hands[p.id].hiddenCount <= 0) continue;
      for (const which of ['min', 'max']) {
        const x = sideSeq(p.id, which)[0];
        if (x && x.v == null) cands.push({ dist: (v) => probAt(x.vals, x.i, v), move: { actionType: 'revealHand', targetId: p.id, which } });
      }
    }
    for (const c of cands) {
      let ev = 0;
      for (const v of VALS) {
        const p = c.dist(v);
        if (p > 0) ev += p * planFor(v, 2).prob * valueOf(v);
      }
      if (!explore || ev > explore.ev) explore = { ev, move: c.move };
    }
  } else if (unknownSlots.length) {
    explore = { ev: 0.15, move: { actionType: 'revealTable', slot: unknownSlots[Math.floor(rand() * unknownSlots.length)] } };
  }
  if (best && best.score > 0.25 && (!explore || best.score >= explore.ev)) return best.plan.certain[0];
  if (explore) return explore.move;
  if (best) return best.plan.certain[0];
  // 沒有未知桌牌也沒有把握：翻自己重複最多的一端
  if (myHidden.length) {
    const a = myHidden.filter((x) => x === myHidden[0]).length;
    const b = myHidden.filter((x) => x === myHidden[myHidden.length - 1]).length;
    return { actionType: 'revealHand', targetId: me, which: a >= b ? 'min' : 'max' };
  }
  return legal[Math.floor(rand() * legal.length)];
}
