import { test, expect, type Page } from "@playwright/test";

/**
 * 全站路由 smoke：四種 demo 身分走過全部頁面，
 * 斷言 HTTP < 400 且無未捕獲的 console 錯誤／例外。
 *
 * 身分 cookie 是 lib/session.ts 的固定 DEMO_SESSIONS（demo 模式限定）。
 * 「Failed to load resource」是瀏覽器對預期內 404（如匿名掃他人紙本）的
 * 網路記錄，不是 app 錯誤，過濾掉。
 */
const IDENTITIES = [
  { name: "anon", sessionId: null },
  { name: "student", sessionId: "ssn_7Kq2vH9mP4xT" },
  { name: "ta", sessionId: "ssn_9Vz4bM2tQ6kF" },
  { name: "teacher", sessionId: "ssn_5Xa7pC3rW8nJ" },
] as const;

const ROUTES: { path: string; identities: string[] }[] = [
  { path: "/", identities: ["anon", "student", "ta", "teacher"] },
  { path: "/auth/error?code=FORBIDDEN", identities: ["anon"] },
  { path: "/p/7K9M3QW2XAR", identities: ["anon", "student"] },
  { path: "/student", identities: ["student"] },
  { path: "/ta/scan", identities: ["ta"] },
  { path: "/ta/score-sheet", identities: ["ta"] },
  { path: "/m", identities: ["ta"] },
  { path: "/m/scan", identities: ["ta"] },
  { path: "/m/list", identities: ["ta"] },
  { path: "/m/pack", identities: ["ta"] },
  { path: "/teacher", identities: ["teacher"] },
  { path: "/teacher/gradebook", identities: ["teacher"] },
  { path: "/teacher/governance", identities: ["teacher"] },
  { path: "/teacher/academic-operations", identities: ["teacher"] },
  { path: "/teacher/papers", identities: ["teacher"] },
  { path: "/teacher/templates", identities: ["teacher"] },
  { path: "/teacher/discrepancies", identities: ["teacher"] },
  { path: "/audit", identities: ["teacher"] },
];

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (text.includes("Failed to load resource")) return;
    errors.push(text);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

for (const identity of IDENTITIES) {
  test.describe(`${identity.name}`, () => {
    test.beforeEach(async ({ context }) => {
      if (identity.sessionId) {
        await context.addCookies([
          { name: "papergrade_demo_session", value: identity.sessionId, url: "http://127.0.0.1:3100" },
        ]);
      }
    });

    for (const route of ROUTES.filter((r) => r.identities.includes(identity.name))) {
      test(`${route.path} renders without errors`, async ({ page }) => {
        const errors = watchErrors(page);
        const response = await page.goto(route.path, { waitUntil: "networkidle" });
        expect(response?.status(), `${route.path} HTTP status`).toBeLessThan(400);
        expect(errors, `${route.path} console errors`).toEqual([]);
      });
    }
  });
}
