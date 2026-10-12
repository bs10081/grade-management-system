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
  { path: "/m/classroom", identities: ["ta"] },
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

/**
 * F2 守門：/ta/score-sheet footer 的課程名來自 repository（demo seed 的實際課程），
 * 不是寫死在 page 原始碼裡。改名後會跟著變的動態性由 tests/score-sheet-footer.test.ts 覆蓋。
 */
test.describe("score-sheet footer 動態課程名", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test.beforeEach(async ({ context }) => {
    await context.addCookies([
      { name: "papergrade_demo_session", value: "ssn_9Vz4bM2tQ6kF", url: "http://127.0.0.1:3100" },
    ]);
  });

  test("footer 顯示目前課程的實際名稱", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/ta/score-sheet", { waitUntil: "networkidle" });
    await expect(page.locator(".score-sheet-page > footer")).toContainText("PaperGrade · 管理學");
    expect(errors, "console errors").toEqual([]);
  });
});

/**
 * 手機導覽統一模型（≤680px）：`/m` 與控制台都是「頂部 hamburger → 左側 drawer」，
 * 不再有底部 tab bar / 頂部橫列兩種擺法。掃描登分在手機指向相機版 /m/scan，
 * 掃描槍收進「進階」群。
 */
test.describe("mobile drawer nav", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ context }) => {
    await context.addCookies([
      { name: "papergrade_demo_session", value: "ssn_9Vz4bM2tQ6kF", url: "http://127.0.0.1:3100" },
    ]);
  });

  test("console: hamburger opens drawer and navigates", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/teacher", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "開啟導覽" }).click();
    await page.getByRole("link", { name: "成績簿與匯出" }).click();
    await expect(page).toHaveURL(/\/teacher\/gradebook/);
    expect(errors, "console errors").toEqual([]);
  });

  test("mobile app: no bottom tabbar; drawer maps scan to /m/scan, wedge under 進階", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/m/list", { waitUntil: "networkidle" });
    await expect(page.locator(".ui-tabbar")).toHaveCount(0);
    await page.getByRole("button", { name: "開啟導覽" }).click();
    await expect(page.getByRole("link", { name: "掃描登分" })).toHaveAttribute("href", "/m/scan");
    await expect(page.getByRole("link", { name: "掃描槍模式" })).toBeVisible();
    expect(errors, "console errors").toEqual([]);
  });
});
