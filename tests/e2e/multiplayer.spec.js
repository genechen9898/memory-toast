// 多人連線端對端測試：多個獨立的瀏覽器 Context 代表不同玩家（不同匿名身分、不同 LocalStorage）
import { test, expect } from '@playwright/test';
import { newPlayer, noHorizontalOverflow } from './helpers.js';

test('三位玩家：建立房間 → 邀請連結加入 → 準備 → 開始 → 即時同步翻牌 → 重新整理恢復座位', async ({ browser }, testInfo) => {
  const host = await newPlayer(browser, testInfo);
  const p2 = await newPlayer(browser, testInfo);
  const p3 = await newPlayer(browser, testInfo);
  const all = [host, p2, p3];

  // 房主建立房間
  await host.page.goto('/');
  await host.page.locator('#nickname').fill('房主小明');
  await host.page.locator('#btn-create').click();
  await host.page.locator('#room-name').fill('測試房');
  await host.page.locator('#max-humans').selectOption('3');
  await host.page.locator('#reveal-ms').selectOption('2000');
  await host.page.locator('#btn-create-submit').click();
  const codeEl = host.page.locator('#room-code-display');
  await expect(codeEl).toHaveText(/^\d{6}$/);
  const code = await codeEl.innerText();
  const invite = await host.page.locator('.invite-url').inputValue();
  expect(invite).toContain(`?room=${code}`);
  await expect(host.page.locator('#btn-start')).toBeDisabled();

  // 其他玩家用邀請連結加入（只需輸入暱稱）
  for (const [i, p] of [p2, p3].entries()) {
    await p.page.goto(`/?room=${code}`);
    await expect(p.page.getByRole('heading', { name: `受邀加入房間 ${code}` })).toBeVisible();
    await p.page.locator('#nickname').fill(`玩家${i + 2}`);
    await p.page.locator('#btn-join').click();
    await expect(p.page.locator('#room-code-display')).toHaveText(code);
  }
  await expect(host.page.locator('.player')).toHaveCount(3);
  await expect(host.page.locator('.player .dot.on')).toHaveCount(3);
  await expect(host.page.locator('#btn-start')).toHaveText(/等待 2 位玩家準備/);
  await p2.page.locator('#btn-ready').click();
  await p3.page.locator('#btn-ready').click();
  await expect(host.page.locator('#btn-start')).toBeEnabled();
  await noHorizontalOverflow(host.page);
  await host.page.locator('#btn-start').click();

  // 每位玩家都進入遊戲，且只看得到自己的 9 張手牌
  for (const p of all) {
    await expect(p.page.locator('.g-table .slot')).toHaveCount(9);
    await expect(p.page.locator('.hand-card')).toHaveCount(9);
    await expect(p.page.locator('.opp')).toHaveCount(2);
    await expect(p.page.locator('.opp .mini-hand .card.face')).toHaveCount(0);
    await noHorizontalOverflow(p.page);
  }
  // 頁面 HTML 不包含其他玩家的手牌數值：比對每位玩家看到的「自己手牌」與他人頁面的 DOM
  const hands = await Promise.all(all.map((p) => p.page.locator('.hand-card').evaluateAll((els) => els.map((e) => e.dataset.value).join(','))));
  for (const p of all) {
    const html = await p.page.locator('.g-players').innerHTML();
    expect(html).not.toMatch(/data-value/);
  }
  expect(hands.every((h) => h.split(',').length === 9)).toBe(true);

  // 找出目前回合的玩家
  let current = null;
  await expect.poll(async () => {
    for (const p of all) if (await p.page.locator('.g-turn.mine').count()) current = p;
    return !!current;
  }).toBe(true);
  const others = all.filter((p) => p !== current);
  for (const o of others) {
    await expect(o.page.locator('.g-table .slot.clickable')).toHaveCount(0);
    await expect(o.page.locator('.pick .btn:enabled')).toHaveCount(0);
  }
  // 輪到誰：自己的手牌框變土黃色；其他人看到那位玩家的框變土黃色
  await expect(current.page.locator('.g-hand.my-turn')).toHaveCount(1);
  for (const o of others) {
    await expect(o.page.locator('.g-hand.my-turn')).toHaveCount(0);
    await expect(o.page.locator('.opp.turn')).toHaveCount(1);
  }

  // 翻牌展示時間：非房主反灰不能改，房主可以改，改完大家都看得到
  const guest = p2;
  await guest.page.getByRole('button', { name: '設定' }).click();
  await expect(guest.page.locator('#pref-reveal')).toBeDisabled();
  await expect(guest.page.getByText('（只有房主可以調整）')).toBeVisible();
  await guest.page.getByRole('button', { name: '完成' }).click();
  await host.page.getByRole('button', { name: '設定' }).click();
  await expect(host.page.locator('#pref-reveal')).toBeEnabled();
  await host.page.locator('#pref-reveal').selectOption('5000');
  await host.page.getByRole('button', { name: '完成' }).click();
  await expect(host.page.getByText('翻牌展示時間改為 5 秒')).toBeVisible();
  await guest.page.getByRole('button', { name: '設定' }).click();
  await expect(guest.page.locator('#pref-reveal')).toHaveValue('5000');
  await guest.page.getByRole('button', { name: '完成' }).click();

  // 連點兩次同一張牌：只翻開一張（重複點擊防護）
  const slot = current.page.locator('.g-table .slot.clickable').first();
  await slot.dblclick();
  for (const p of all) await expect(p.page.locator('.g-table .flip.up')).toHaveCount(1);
  const revealedValue = await current.page.locator('.g-table .flip.up .flip-front .num').innerText();
  for (const o of others) await expect(o.page.locator('.g-table .flip.up .flip-front .num')).toHaveText(revealedValue);

  // 其中一位玩家重新整理頁面 → 自動回到原座位與遊戲進度
  const reloader = others[0];
  const before = await reloader.page.locator('.hand-card').evaluateAll((els) => els.map((e) => e.dataset.value).join(','));
  await reloader.page.reload();
  await expect(reloader.page.locator('.hand-card')).toHaveCount(9);
  const after = await reloader.page.locator('.hand-card').evaluateAll((els) => els.map((e) => e.dataset.value).join(','));
  expect(after).toBe(before);
  await expect(reloader.page.locator('.g-table .flip.up')).toHaveCount(1);
  await expect(host.page.locator('.opp .dot.on')).toHaveCount(2);

  // 叫別人的最小牌：被叫的人看到自己那張吐司往上跳，並寫著是誰叫的
  await current.page.locator('.opp').first().locator('.pick .btn').first().click();
  await expect.poll(async () => {
    let n = 0;
    for (const o of others) n += await o.page.locator('.hand-card.called .edge-tag.called', { hasText: '叫了' }).count();
    return n;
  }).toBe(1);
  await expect(current.page.locator('.hand-card.called')).toHaveCount(0);
  await expect(current.page.locator('.opp .pick .btn.has-picked')).toHaveCount(1);

  await host.page.screenshot({ path: `test-results/screens/online-${testInfo.project.name}.png`, fullPage: true });
  for (const p of all) await p.ctx.close();
});

test('房主暫停／恢復；遊戲開始後新玩家無法加入', async ({ browser }, testInfo) => {
  const ps = [];
  for (let i = 0; i < 3; i++) ps.push(await newPlayer(browser, testInfo));
  const [host, a, b] = ps;
  await host.page.goto('/');
  await host.page.locator('#nickname').fill('主持人');
  await host.page.locator('#btn-create').click();
  await host.page.locator('#max-humans').selectOption('4');
  await host.page.locator('#btn-create-submit').click();
  const code = await host.page.locator('#room-code-display').innerText();
  for (const [i, p] of [a, b].entries()) {
    await p.page.goto(`/?room=${code}`);
    await p.page.locator('#nickname').fill(`P${i}`);
    await p.page.locator('#btn-join').click();
    await p.page.locator('#btn-ready').click();
  }
  await expect(host.page.locator('#btn-start')).toBeEnabled();
  await host.page.locator('#btn-start').click();
  await expect(a.page.locator('.g-table')).toBeVisible();
  await host.page.locator('[data-menu="pause"]').click();
  await expect(a.page.locator('.pause-card')).toContainText('房主暫停了遊戲');
  await expect(a.page.locator('.g-table .slot.clickable')).toHaveCount(0);
  await host.page.locator('[data-menu="resume"]').click();
  await expect(a.page.locator('.pause-card')).toHaveCount(0);

  const late = await newPlayer(browser, testInfo);
  await late.page.goto(`/?room=${code}`);
  await late.page.locator('#nickname').fill('遲到的人');
  await late.page.locator('#btn-join').click();
  await expect(late.page.locator('.toast.error')).toContainText('遊戲進行中');
  await expect(late.page.locator('.g-table')).toHaveCount(0);
  for (const p of [...ps, late]) await p.ctx.close();
});

test('混和戰：1 位真人 + 2 隻電腦就能開局，房主在等待室調整電腦，電腦會自己出牌', async ({ browser }, testInfo) => {
  const host = await newPlayer(browser, testInfo);
  const friend = await newPlayer(browser, testInfo);
  await host.page.goto('/');
  await host.page.locator('#nickname').fill('獨行俠');
  await host.page.locator('#btn-create').click();
  await host.page.locator('#max-humans').selectOption('2');
  await host.page.locator('.step-plus').click();
  await expect(host.page.locator('#mix-summary')).toHaveText('本房：真人 2 ＋ 電腦 1 ＝ 3 人');
  await host.page.locator('.bot-row[data-bot="0"] .lv-expert').click();
  await host.page.locator('#reveal-ms').selectOption('2000');
  await host.page.locator('#btn-create-submit').click();
  const code = await host.page.locator('#room-code-display').innerText();
  await expect(host.page.locator('.player.bot')).toHaveCount(1);
  await expect(host.page.locator('.player.bot .lv-expert')).toHaveAttribute('aria-checked', 'true');
  await expect(host.page.locator('.player.empty-seat')).toHaveCount(1);

  // 朋友加入：看得到電腦與強度，但不能改
  await friend.page.goto(`/?room=${code}`);
  await friend.page.locator('#nickname').fill('朋友');
  await friend.page.locator('#btn-join').click();
  await expect(friend.page.locator('.player.bot .lv-badge')).toHaveText('超強');
  await expect(friend.page.locator('.player.bot .lv-pick')).toHaveCount(0);
  await expect(friend.page.locator('#btn-add-bot')).toHaveCount(0);

  // 房主再加一隻電腦（上限自動 +1）並改成「強」
  await host.page.locator('#btn-add-bot').click();
  await expect(host.page.locator('.player.bot')).toHaveCount(2);
  await host.page.locator('.player.bot').nth(1).locator('.lv-hard').click();
  await expect(friend.page.locator('.player.bot .lv-badge')).toHaveText(['超強', '強']);
  await friend.page.locator('#btn-ready').click();
  await expect(host.page.locator('#btn-start')).toBeEnabled();
  await host.page.locator('#btn-start').click();

  for (const p of [host, friend]) {
    await expect(p.page.locator('.opp')).toHaveCount(3);
    await expect(p.page.locator('.opp .tag.bot')).toHaveCount(2);
  }
  // 電腦會自己出牌：等到電腦的回合，然後看到它翻牌（回合或版本前進）
  const botTurn = host.page.locator('.opp.turn .tag.bot');
  for (let i = 0; i < 40 && !(await botTurn.count()); i++) {
    if (await host.page.locator('.g-turn.mine').count()) {
      await host.page.locator('.g-table .slot.clickable').first().click().catch(() => {});
    } else if (await friend.page.locator('.g-turn.mine').count()) {
      await friend.page.locator('.g-table .slot.clickable').first().click().catch(() => {});
    }
    await host.page.waitForTimeout(800);
  }
  await expect(botTurn).toHaveCount(1);
  const turnText = await host.page.locator('.g-turn').innerText();
  // 沒有任何真人操作，電腦自己翻完並把回合交出去
  await expect(host.page.locator('.g-turn')).not.toHaveText(turnText, { timeout: 25000 });
  await noHorizontalOverflow(host.page);
  for (const p of [host, friend]) await p.ctx.close();
});
