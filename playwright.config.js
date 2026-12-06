// Playwright 設定：需先啟動 Firebase Emulator（含 hosting），請用 npm run test:e2e
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-results.json' }]],
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:5050',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'zh-TW',
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit-desktop', use: { ...devices['Desktop Safari'] } },
    // 以下為「瀏覽器模擬」，不等同實機測試
    { name: 'webkit-iphone-13', use: { ...devices['iPhone 13'] } },
    { name: 'chromium-pixel-7', use: { ...devices['Pixel 7'] } },
  ],
});
