#!/usr/bin/env node
/**
 * UI 視覺基線截圖工具。
 *
 * 用 demo 身分 cookie 走過全部路由，把全頁截圖存到 <repo>/output/ui-baseline/<身分>/<路由>.png。
 * 設計系統重構前後各跑一次，人工比對跑版。
 *
 * 用法：先 `npm run dev`（port 3100），再 `node scripts/ui-baseline.mjs [--out <dir>]`
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const BASE = process.env.UI_BASELINE_URL ?? "http://localhost:3100";
const OUT = resolve(process.argv.indexOf("--out") >= 0
  ? process.argv[process.argv.indexOf("--out") + 1]
  : "../output/ui-baseline");

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

// demo session cookie（lib/session.ts 的固定 DEMO_SESSIONS）
const IDENTITIES = [
  { name: "anon", sessionId: null },
  { name: "student", sessionId: "ssn_7Kq2vH9mP4xT" }, // user-amy 林安妤
  { name: "ta", sessionId: "ssn_9Vz4bM2tQ6kF" },      // user-ta 助教明哲
  { name: "teacher", sessionId: "ssn_5Xa7pC3rW8nJ" }, // user-teacher 簡老師
];

const ROUTES = [
  { path: "/", viewport: "desktop", identities: ["anon", "student", "ta", "teacher"] },
  { path: "/login", viewport: "desktop", identities: ["anon"] },
  { path: "/auth/error?code=FORBIDDEN", viewport: "desktop", identities: ["anon"], slug: "auth-error" },
  { path: "/p/7K9M3QW2XAR", viewport: "desktop", identities: ["anon", "student"] },
  { path: "/student", viewport: "desktop", identities: ["student"] },
  { path: "/ta/scan", viewport: "desktop", identities: ["ta"] },
  { path: "/ta/score-sheet", viewport: "desktop", identities: ["ta"] },
  { path: "/m", viewport: "mobile", identities: ["ta"] },
  { path: "/m/scan", viewport: "mobile", identities: ["ta"] },
  { path: "/m/list", viewport: "mobile", identities: ["ta"] },
  { path: "/m/pack", viewport: "mobile", identities: ["ta"] },
  { path: "/teacher", viewport: "desktop", identities: ["teacher"] },
  { path: "/teacher/gradebook", viewport: "desktop", identities: ["teacher"] },
  { path: "/teacher/governance", viewport: "desktop", identities: ["teacher"] },
  { path: "/teacher/academic-operations", viewport: "desktop", identities: ["teacher"] },
  { path: "/teacher/papers", viewport: "desktop", identities: ["teacher"] },
  { path: "/teacher/templates", viewport: "desktop", identities: ["teacher"] },
  { path: "/teacher/discrepancies", viewport: "desktop", identities: ["teacher"] },
  { path: "/audit", viewport: "desktop", identities: ["teacher"] },
];

function slug(path) {
  return path.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-") || "home";
}

const browser = await chromium.launch();
let failures = 0;
for (const identity of IDENTITIES) {
  const context = await browser.newContext({
    viewport: DESKTOP,
    deviceScaleFactor: 1,
  });
  if (identity.sessionId) {
    await context.addCookies([{
      name: "papergrade_demo_session",
      value: identity.sessionId,
      url: BASE,
    }]);
  }
  for (const route of ROUTES) {
    if (!route.identities.includes(identity.name)) continue;
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    const url = `${BASE}${route.path}`;
    try {
      await page.setViewportSize(route.viewport === "mobile" ? MOBILE : DESKTOP);
      const response = await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
      const status = response?.status() ?? 0;
      const dir = resolve(OUT, identity.name);
      mkdirSync(dir, { recursive: true });
      const file = resolve(dir, `${route.slug ?? slug(route.path)}.png`);
      await page.screenshot({ path: file, fullPage: true });
      const flag = consoleErrors.length ? ` console-errors:${consoleErrors.length}` : "";
      if (status >= 400) failures += 1;
      console.log(`✓ ${identity.name.padEnd(8)} ${route.path.padEnd(34)} ${status}${flag}`);
    } catch (error) {
      failures += 1;
      console.error(`✗ ${identity.name} ${route.path}: ${error.message}`);
    } finally {
      await page.close();
    }
  }
  await context.close();
}
await browser.close();
console.log(`baseline 完成 → ${OUT}${failures ? `（${failures} 個失敗）` : ""}`);
process.exit(failures ? 1 : 0);
