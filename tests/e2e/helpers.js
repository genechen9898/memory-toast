import { expect } from '@playwright/test';

/** 依目前專案（裝置模擬）建立獨立的瀏覽器 Context，代表一位玩家 */
export async function newPlayer(browser, testInfo) {
  const u = testInfo.project.use;
  const ctx = await browser.newContext({
    baseURL: u.baseURL,
    viewport: u.viewport,
    userAgent: u.userAgent,
    deviceScaleFactor: u.deviceScaleFactor,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
    locale: 'zh-TW',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  return { ctx, page };
}

export async function noHorizontalOverflow(page) {
  // 手機版改由 .app 內部捲動，所以 .app 的內容寬度也要檢查
  const r = await page.evaluate(() => ({ sw: Math.max(document.documentElement.scrollWidth, document.querySelector('.app')?.scrollWidth || 0), iw: window.innerWidth }));
  expect(r.sw, `頁面寬 ${r.sw} 超過視窗 ${r.iw}`).toBeLessThanOrEqual(r.iw + 1);
}

/** 可見的按鈕都至少 44×44 CSS px */
export async function touchTargetsOk(page, selector = 'button:visible') {
  const small = await page.$$eval(selector, (els) =>
    els
      .filter((e) => !e.disabled || true)
      .map((e) => {
        const b = e.getBoundingClientRect();
        return { t: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20), w: Math.round(b.width), h: Math.round(b.height) };
      })
      .filter((b) => b.w > 0 && b.h > 0 && (b.w < 43.5 || b.h < 43.5)),
  );
  expect(small, `觸控目標小於 44px：${JSON.stringify(small)}`).toEqual([]);
}

export async function setNickname(page, name) {
  await page.locator('#nickname').fill(name);
}
