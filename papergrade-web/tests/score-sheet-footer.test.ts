import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { actor } = vi.hoisted(() => ({
  actor: { id: "user-ta", displayName: "助教明哲", role: "assistant" as const },
}));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => actor }));

import ScoreSheetPage from "@/app/ta/score-sheet/page";
import { getRepository, resetRepositoryForTests } from "@/lib/repository/memory";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";

/**
 * F2 守門：/ta/score-sheet footer 不得硬編碼課程名稱，
 * 必須依 repository 裡「目前使用者所屬課程」動態顯示。
 */
async function renderFooter(): Promise<string> {
  const html = renderToStaticMarkup(await ScoreSheetPage());
  const match = html.match(/<footer>([\s\S]*?)<\/footer>/);
  expect(match, "頁面必須有 footer").not.toBeNull();
  return match![1];
}

describe("score-sheet footer 動態課程名", () => {
  beforeEach(() => {
    process.env.PAPERGRADE_REPOSITORY = "memory";
    resetRepositoryForTests();
  });
  afterEach(() => {
    // 還原全域 memory repo：同 worker 之後的測試檔（如 export-service）依賴 seed 的課程名。
    resetRepositoryForTests();
    delete process.env.PAPERGRADE_REPOSITORY;
  });

  it("頁面原始碼不含硬編碼課程名「管理學」", () => {
    const source = readFileSync(
      path.join(process.cwd(), "app/ta/score-sheet/page.tsx"),
      "utf8",
    );
    expect(source).not.toContain("管理學");
  });

  it("footer 顯示 seed 課程的實際名稱", async () => {
    const footer = await renderFooter();
    expect(footer).toContain("管理學");
    expect(footer).toContain("PaperGrade");
  });

  it("課程改名後 footer 跟著變（證明是動態取自 repository）", async () => {
    const repo = getRepository();
    const course = repo.findCourse(DEMO_COURSE_ID)!;
    repo.saveCourse({ ...course, name: "線性代數" });
    const footer = await renderFooter();
    expect(footer).toContain("線性代數");
    expect(footer).not.toContain("管理學");
  });

  it("多課程助教所屬的全部課程名稱都出現在 footer", async () => {
    const repo = getRepository();
    const base = repo.findCourse(DEMO_COURSE_ID)!;
    repo.saveCourse({ ...base, id: "course-la-2026", name: "線性代數", term: "115-1" });
    const footer = await renderFooter();
    expect(footer).toContain("管理學");
    expect(footer).toContain("線性代數");
  });
});
