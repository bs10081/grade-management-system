import { test, expect, type Page } from "@playwright/test";

/**
 * 課堂操作端到端：加分三目標（小數）、重送不重複、撤銷回退、掃描出缺勤
 * 更正與撤銷、兩分頁即時更新、原作業登分回歸。
 *
 * 隔離：demo auth + memory repository（playwright.config 的 webServer env），
 * 與正式 PostgreSQL 完全無關。seed 是 process-wide，寫入會跨測試保留——
 * 每個測試用不同的學生／日期，並用 serial 模式固定順序。
 *
 * 掃描需要相機，e2e 不驅動相機；掃描 API 用 seed 的已知 token 直接打
 * （QR 只是辨認學生的載體，API 層就是掃描端點的真實契約）。
 */
const TA_COOKIE = { name: "papergrade_demo_session", value: "ssn_9Vz4bM2tQ6kF", url: "http://127.0.0.1:3100" };
const TEACHER_COOKIE = { name: "papergrade_demo_session", value: "ssn_5Xa7pC3rW8nJ", url: "http://127.0.0.1:3100" };
const COURSE = "course-management-2026";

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

async function apiPost(page: Page, path: string, body: unknown, idempotencyKey: string) {
  return page.request.post(path, {
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    data: JSON.stringify(body),
  });
}

test.describe("classroom operations", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeEach(async ({ context }) => {
    await context.addCookies([TEACHER_COOKIE]);
  });

  test("加分三目標含小數：入帳、換算欄位與原始成績不動", async ({ page }) => {
    const before = await page.request.get(`/api/teacher/dashboard?courseId=${COURSE}`);
    const beforeBody = await before.json();
    const ben = beforeBody.data.students.find((row: { student: { id: string } }) => row.student.id === "user-ben");

    // 學期 +1.5
    const semester = await apiPost(page, "/api/teacher/bonuses", {
      courseId: COURSE, studentUserId: "user-ben", date: "2026-07-11",
      target: "semester", points: 1.5, reason: "e2e 學期加分",
    }, "e2e-bonus-sem");
    expect(semester.status()).toBe(201);
    expect(await semester.json()).toMatchObject({
      data: { bonus: { pointsPaper: 1.5, pointsSystem: 1.5, target: "semester" }, idempotentReplay: false },
    });

    // 指定評量（seed 紙本=系統 10/10：+2 → 系統 +2，快照欄位存在）
    const assessment = await apiPost(page, "/api/teacher/bonuses", {
      courseId: COURSE, studentUserId: "user-ben", date: "2026-07-11",
      target: "assessment", assessmentId: "assessment-hw1", points: 2, reason: "e2e 評量加分",
    }, "e2e-bonus-asmt");
    expect(assessment.status()).toBe(201);
    expect(await assessment.json()).toMatchObject({
      data: { bonus: { pointsPaper: 2, pointsSystem: 2, paperMaxScore: 10, systemMaxScore: 10 } },
    });

    // 互動 +0.5
    const interaction = await apiPost(page, "/api/teacher/bonuses", {
      courseId: COURSE, studentUserId: "user-ben", date: "2026-07-11",
      target: "interaction", points: 0.5, reason: "e2e 互動加分",
    }, "e2e-bonus-int");
    expect(interaction.status()).toBe(201);

    // 重送同一 idempotency key：不重複入帳
    const replay = await apiPost(page, "/api/teacher/bonuses", {
      courseId: COURSE, studentUserId: "user-ben", date: "2026-07-11",
      target: "semester", points: 1.5, reason: "e2e 學期加分",
    }, "e2e-bonus-sem");
    expect(replay.status()).toBe(201);
    expect((await replay.json()).data.idempotentReplay).toBe(true);

    // Dashboard：加分可見、原始成績不動
    const after = await page.request.get(`/api/teacher/dashboard?courseId=${COURSE}`);
    const afterBen = (await after.json()).data.students.find((row: { student: { id: string } }) => row.student.id === "user-ben");
    expect(afterBen.bonusSummary.semester).toBe(1.5);
    expect(afterBen.bonusSummary.interaction).toBe(0.5);
    const hw = afterBen.results.find((item: { assessmentId: string }) => item.assessmentId === "assessment-hw1");
    expect(hw.score).toBe(ben.results.find((item: { assessmentId: string }) => item.assessmentId === "assessment-hw1").score);
  });

  test("撤銷加分：分數回退、歷史保留（UI 走 Dashboard 明細）", async ({ page }) => {
    const created = await apiPost(page, "/api/teacher/bonuses", {
      courseId: COURSE, studentUserId: "user-cara", date: "2026-07-11",
      target: "semester", points: 3, reason: "e2e 待撤銷加分",
    }, "e2e-bonus-rev");
    const bonusId = (await created.json()).data.bonus.id;

    const errors = watchErrors(page);
    await page.goto("/teacher", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "王佳穎" }).first().click();
    await page.getByRole("button", { name: "撤銷" }).first().click();
    await page.getByLabel("撤銷原因").fill("e2e 重複登記撤銷");
    await page.getByRole("button", { name: "確認撤銷" }).click();
    await expect(page.getByText("已撤銷").first()).toBeVisible({ timeout: 10_000 });
    expect(errors, "console errors").toEqual([]);

    const history = await page.request.get(`/api/teacher/bonuses?courseId=${COURSE}&studentUserId=user-cara`);
    const rows = (await history.json()).data as { id: string; status: string; revokeReason: string }[];
    const revoked = rows.find((row) => row.id === bonusId)!;
    expect(revoked.status).toBe("revoked");
    expect(revoked.revokeReason).toBe("e2e 重複登記撤銷");
  });

  test("掃描出缺勤：缺席→遲到需明確更正，撤銷回到未判定", async ({ page }) => {
    const date = "2026-07-12";
    const token = "7K9M3QW2XAR"; // seed：user-amy 的作業一紙本

    const absent = await apiPost(page, "/api/teacher/attendance/scan", {
      courseId: COURSE, token, date, mode: "absent",
    }, "e2e-att-absent");
    expect(absent.status()).toBe(201);
    expect(await absent.json()).toMatchObject({ data: { record: { recordType: "absent" }, idempotentReplay: false } });

    // 同狀態重掃：不新增第二筆
    const again = await apiPost(page, "/api/teacher/attendance/scan", {
      courseId: COURSE, token, date, mode: "absent",
    }, "e2e-att-absent-2");
    expect(again.status()).toBe(201);
    expect((await again.json()).data.idempotentReplay).toBe(true);

    // 不同狀態不可默默覆寫 → 409
    const late = await apiPost(page, "/api/teacher/attendance/scan", {
      courseId: COURSE, token, date, mode: "late",
    }, "e2e-att-late");
    expect(late.status()).toBe(409);

    // 明確更正 + 原因
    const corrected = await apiPost(page, "/api/teacher/attendance/scan", {
      courseId: COURSE, token, date, mode: "late", confirmCorrection: true, reason: "e2e 更正為遲到",
    }, "e2e-att-late-ok");
    expect(corrected.status()).toBe(201);
    const recordId = (await corrected.json()).data.record.id;

    const roster = await page.request.get(`/api/teacher/attendance?courseId=${COURSE}&date=${date}`);
    const amy = (await roster.json()).data.students.find((row: { student: { id: string } }) => row.student.id === "user-amy");
    expect(amy.status).toBe("late");

    // 撤銷 → 回到未判定
    const revoked = await apiPost(page, `/api/teacher/attendance/${recordId}`, { reason: "e2e 撤銷出缺勤" }, "e2e-att-rev");
    expect(revoked.status()).toBe(200);
    const roster2 = await page.request.get(`/api/teacher/attendance?courseId=${COURSE}&date=${date}`);
    const amy2 = (await roster2.json()).data.students.find((row: { student: { id: string } }) => row.student.id === "user-amy");
    expect(amy2.status).toBeNull();
  });

  test("跨課程／失效 token 的掃描被拒絕", async ({ page }) => {
    const cross = await apiPost(page, "/api/teacher/attendance/scan", {
      courseId: "course-nonexistent", token: "7K9M3QW2XAR", date: "2026-07-13", mode: "absent",
    }, "e2e-att-cross");
    expect(cross.status()).toBe(404);

    const bad = await apiPost(page, "/api/teacher/attendance/scan", {
      courseId: COURSE, token: "7K9M3QW2XAA", date: "2026-07-13", mode: "absent",
    }, "e2e-att-bad");
    expect(bad.status()).toBe(400);
  });

  test("兩分頁即時更新：一頁寫入，另一頁不重整即可見", async ({ page, context }) => {
    const errors = watchErrors(page);
    await page.goto("/teacher", { waitUntil: "networkidle" });
    await expect(page.getByTestId("dashboard-updated")).toBeVisible();

    // 另一身分（TA）從另一個 context 寫入加分
    const other = await context.newPage();
    await other.context().addCookies([TA_COOKIE]);
    const write = await apiPost(other, "/api/teacher/bonuses", {
      courseId: COURSE, studentUserId: "user-david", date: "2026-07-11",
      target: "semester", points: 2.5, reason: "e2e 兩分頁更新",
    }, "e2e-bonus-live");
    expect(write.status()).toBe(201);

    // 已載入的 Dashboard 不重整：5 秒輪詢內出現 +2.5 加分徽章
    const davidRow = page.getByRole("row").filter({ hasText: "黃大維" });
    await expect(davidRow.getByText("+2.5")).toBeVisible({ timeout: 15_000 });
    expect(errors, "console errors").toEqual([]);
    await other.close();
  });

  test("原作業掃描登分流程回歸：token 定位 + 寫入分數不受影響", async ({ page }) => {
    const errors = watchErrors(page);
    const resolved = await page.request.get(`/api/papers/resolve?token=7K9M3QW2XAR`);
    expect(resolved.status()).toBe(200);
    const paper = await resolved.json();
    expect(paper.data.student.id).toBe("user-amy");

    const written = await apiPost(page, "/api/grades", {
      token: "7K9M3QW2XAR", score: 7, expectedVersion: paper.data.grade.version,
      confirmOverwrite: paper.data.grade.score !== null,
      ...(paper.data.grade.score !== null ? { note: "覆寫原因：e2e 回歸測試" } : {}),
    }, "e2e-grade-regression");
    expect(written.status()).toBe(200);
    expect(await written.json()).toMatchObject({ data: { outcome: "written", grade: { score: 7 } } });

    await page.goto("/m/scan?token=7K9M3QW2XAR", { waitUntil: "networkidle" });
    await expect(page.getByText("黃大維")).toHaveCount(0); // 這是林安妤的紙本，不是別人
    expect(errors, "console errors").toEqual([]);
  });

  test("手機課堂操作頁可載入（加分＋點名模式）", async ({ page }) => {
    const errors = watchErrors(page);
    const response = await page.goto("/m/classroom", { waitUntil: "networkidle" });
    expect(response?.status(), "/m/classroom HTTP").toBeLessThan(400);
    await expect(page.getByRole("button", { name: "出缺勤", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "加分", exact: true })).toBeVisible();
    expect(errors, "console errors").toEqual([]);
  });
});

test.describe("classroom operations (mobile viewport)", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.beforeEach(async ({ context }) => {
    await context.addCookies([TA_COOKIE]);
  });
  test("手機課堂操作頁可載入（加分＋點名模式）", async ({ page }) => {
    const errors = watchErrors(page);
    const response = await page.goto("/m/classroom", { waitUntil: "networkidle" });
    expect(response?.status(), "/m/classroom HTTP").toBeLessThan(400);
    await expect(page.getByRole("button", { name: "出缺勤", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "加分", exact: true })).toBeVisible();
    expect(errors, "console errors").toEqual([]);
  });
});
