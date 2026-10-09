import { defineConfig } from "@playwright/test";

/**
 * UI smoke 測試：build + start（port 3100、demo 模式、memory repository、零 secrets）。
 * 抓「頁面掛了」：路由 HTTP 狀態 + 未捕獲 console 錯誤。跑版不在此覆蓋（人工 baseline 比對）。
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    viewport: { width: 1280, height: 900 },
  },
  webServer: {
    command: "npm run build && npm run start",
    url: "http://127.0.0.1:3100",
    timeout: 240_000,
    reuseExistingServer: !process.env.CI,
    env: {
      PAPERGRADE_AUTH_MODE: "demo",
      PAPERGRADE_ALLOW_DEMO_AUTH: "1",
      PAPERGRADE_ALLOW_EPHEMERAL: "1",
    },
  },
});
