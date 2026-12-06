import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { noHorizontalOverflow, touchTargetsOk } from './helpers.js';

const standaloneUrl = pathToFileURL(path.resolve('standalone.html')).href;

test('standalone.html：離線預覽版標示清楚，多人功能停用，可完成單機翻牌', async ({ page }) => {
  const requests = [];
  page.on('request', (r) => !r.url().startsWith('file:') && !r.url().startsWith('data:') && requests.push(r.url()));
  await page.goto(standaloneUrl);
  await expect(page.locator('#standalone-notice')).toBeVisible();
  await expect(page.locator('#btn-create')).toBeDisabled();
  await page.locator('#nickname').fill('測試員');
  await page.locator('#btn-offline').click();
  await page.locator('#btn-offline-start').click();
  await expect(page.locator('.g-table')).toBeVisible();
  await expect(page.locator('.hand-card')).toHaveCount(7); // 4 人：每人 7 張
  // 等到輪到自己（電腦玩家會自動進行）
  await expect(page.locator('.g-turn.mine')).toBeVisible({ timeout: 90_000 });
  await page.locator('.g-table .slot.clickable').first().click();
  await expect(page.locator('.g-table .flip.up')).toHaveCount(1);
  await expect(page.locator('.g-progress .card.face')).toHaveCount(1);
  expect(requests, '離線版不得發出網路請求').toEqual([]);
});

test('單機練習：自己的手牌只有最大與最小可以點，非自己回合按鈕停用', async ({ page }) => {
  await page.goto('/');
  await page.locator('#nickname').fill('阿練');
  await page.locator('#btn-offline').click();
  await page.locator('.step-minus').click();
  await expect(page.locator('#bot-count')).toHaveAttribute('data-value', '2');
  await expect(page.locator('.bot-row')).toHaveCount(2);
  await page.locator('#btn-offline-start').click();
  await expect(page.locator('.hand-card')).toHaveCount(9);
  // 自己回合前：所有翻牌按鈕停用
  const turnText = await page.locator('.g-turn').innerText();
  if (!/輪到你/.test(turnText)) {
    await expect(page.locator('.g-table .slot.clickable')).toHaveCount(0);
    await expect(page.locator('.pick .btn:enabled')).toHaveCount(0);
  }
  await expect(page.locator('.g-turn.mine')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.hand-card.clickable')).toHaveCount(2);
  const vals = await page.locator('.hand-card').evaluateAll((els) => els.map((e) => Number(e.dataset.value)));
  expect(vals).toEqual([...vals].sort((a, b) => a - b));
  await page.locator('.hand-card.clickable').first().click();
  await expect(page.locator('.hand-card.revealed')).toHaveCount(1);
});

for (const vp of [
  { width: 320, height: 640 },
  { width: 375, height: 812 },
  { width: 812, height: 375 },
  { width: 768, height: 1024 },
  { width: 1920, height: 1080 },
]) {
  test(`版面 ${vp.width}×${vp.height}：無橫向溢出、觸控目標 ≥ 44px`, async ({ page }) => {
    await page.setViewportSize(vp);
    await page.goto('/');
    await noHorizontalOverflow(page);
    await touchTargetsOk(page, 'button:visible:not(.avatar-opt)');
    await page.locator('#nickname').fill('版面測試');
    await page.locator('#btn-offline').click();
    await page.locator('.step-plus').click();
    await page.locator('.step-plus').click();
    await expect(page.locator('#bot-count')).toHaveAttribute('data-value', '5');
    await noHorizontalOverflow(page);
    await page.locator('#btn-offline-start').click();
    await expect(page.locator('.g-table')).toBeVisible();
    await noHorizontalOverflow(page);
    await touchTargetsOk(page, '.g-menu button:visible, .pick button:visible, .slot:visible, .hand-card:visible, .icon-btn:visible');
    await page.screenshot({ path: `test-results/screens/offline-${vp.width}x${vp.height}-${test.info().project.name}.png`, fullPage: true });
  });
}

test('規則與音效設定：可開啟，設定只存非敏感資料', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '📖 遊戲規則' }).click();
  await expect(page.getByRole('dialog', { name: '遊戲規則' })).toContainText('1-6、1-8、2-5、2-9、3-4、3-10、4-11、5-12');
  await page.getByRole('button', { name: '我知道了' }).click();
  await page.getByRole('button', { name: '🔊 音效與動畫' }).click();
  await page.locator('#pref-motion').check();
  await page.getByRole('button', { name: '完成' }).click();
  await expect(page.locator('html')).toHaveClass(/reduce-motion/);
  const stored = await page.evaluate(() => localStorage.getItem('memory-toast.v1'));
  expect(JSON.parse(stored)).toMatchObject({ reducedMotion: true });
  expect(stored).not.toMatch(/"cards"|"hand"|"value"/);

  // 隱私與安全說明：可開啟，並能清除這台裝置的資料
  await page.getByRole('button', { name: '🔒 隱私與安全說明' }).click();
  await expect(page.getByRole('dialog', { name: '隱私與安全說明' })).toContainText('沒有廣告、沒有分析追蹤工具');
  await page.getByRole('button', { name: '清除這台裝置的資料' }).click();
  await page.getByRole('button', { name: '清除', exact: true }).click();
  await expect(page.getByText('已清除這台裝置的資料')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('memory-toast.v1'))).toBeNull();
});

test('單機練習：每隻電腦可以各自選強度，遊戲中顯示在名牌上', async ({ page }) => {
  await page.goto('/');
  await page.locator('#nickname').fill('阿強');
  await page.locator('#btn-offline').click();
  await page.locator('.bot-row[data-bot="0"] .lv-expert').click();
  await page.locator('.bot-row[data-bot="1"] .lv-hard').click();
  await expect(page.locator('.bot-row[data-bot="0"] .lv-expert')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#bot-all-level').selectOption('easy');
  await expect(page.locator('.bot-row .lv-easy.on')).toHaveCount(3);
  await page.locator('.bot-row[data-bot="2"] .lv-expert').click();
  await page.locator('#btn-offline-start').click();
  await expect(page.locator('.opp .tag.bot')).toHaveText(['電腦·簡單', '電腦·簡單', '電腦·超強']);
});

// 模擬不支援 aspect-ratio 的舊版內建瀏覽器（例如舊版 LINE），所有吐司、三明治圖示仍要有高度
test('舊版內建瀏覽器（無 aspect-ratio）：規則圖示與牌桌的吐司都看得到', async ({ page }) => {
  const noAspect = '*, *::before, *::after { aspect-ratio: auto !important; }';
  const flat = () => page.evaluate(() => [...document.querySelectorAll('.card, .flip, .sandwich, .slot.empty')]
    .filter((e) => e.getClientRects().length && getComputedStyle(e).display !== 'none')
    .map((e) => { const r = e.getBoundingClientRect(); return { c: e.getAttribute('class'), w: Math.round(r.width), h: Math.round(r.height) }; })
    .filter((x) => x.w > 0 && Math.abs(x.h - x.w) > 2));
  await page.goto('/');
  await page.addStyleTag({ content: noAspect });
  await page.getByRole('button', { name: '📖 遊戲規則' }).click();
  await expect(page.locator('.gd-fig .card').first()).toBeVisible();
  expect(await flat(), '規則圖示不可被壓扁或變成 0 高').toEqual([]);
  await page.getByRole('button', { name: '我知道了' }).click();
  await page.locator('#nickname').fill('舊瀏覽器');
  await page.locator('#btn-offline').click();
  await page.locator('#btn-offline-start').click();
  await expect(page.locator('.g-table')).toBeVisible();
  expect(await flat(), '牌桌與手牌的吐司不可被壓扁或變成 0 高').toEqual([]);
});
