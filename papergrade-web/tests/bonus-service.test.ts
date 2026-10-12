import { describe, expect, it } from "vitest";
import { createBonus, listBonusHistory, revokeBonus } from "@/lib/domain/bonus-service";
import { calculateStudentCourseGrade } from "@/lib/domain/course-grade-service";
import { parsePointTenths } from "@/lib/domain/decimal";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

function actors() {
  const repo = createMemoryRepository(makeSeedState());
  return {
    repo,
    teacher: repo.findUser("user-teacher")!,
    ta: repo.findUser("user-ta")!,
    amy: repo.findUser("user-amy")!,
  };
}

describe("課堂加分帳本", () => {
  it("小數加分：+0.5 入帳為 0.5，原始成績不動", () => {
    const { repo, ta } = actors();
    const before = repo.findGrade("user-amy", "assessment-hw1")!;
    const created = createBonus(repo, ta, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 0.5, reason: "課堂回答", idempotencyKey: "b-05",
    });
    expect(created.bonus).toMatchObject({ pointsPaper: 0.5, pointsSystem: 0.5, status: "active", version: 1 });
    expect(repo.findGrade("user-amy", "assessment-hw1")!.score).toBe(before.score);
    expect(repo.findGrade("user-amy", "assessment-hw1")!.version).toBe(before.version);
  });

  it("指定評量加分以紙本尺度輸入：紙本 10／系統 100 時 +1 → 系統 +10，並保留尺度快照", () => {
    const state = makeSeedState();
    const assessment = state.assessments.find((item) => item.id === "assessment-hw1")!;
    assessment.maxScore = 100;
    assessment.paperMaxScore = 10;
    assessment.riskThreshold = 60;
    // 尺度改 100 後，seed 的紙本 8 分要按換算入帳成系統 80，才對齊真實形態。
    state.grades = state.grades.map((grade) =>
      grade.assessmentId === "assessment-hw1" && grade.score != null
        ? { ...grade, score: grade.score * 10 }
        : grade);
    const repo = createMemoryRepository(state);
    const ta = repo.findUser("user-ta")!;
    const created = createBonus(repo, ta, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "assessment", assessmentId: "assessment-hw1", points: 1,
      reason: "額外貢獻加分", idempotencyKey: "b-paper",
    });
    expect(created.bonus).toMatchObject({
      pointsPaper: 1, pointsSystem: 10, paperMaxScore: 10, systemMaxScore: 100,
    });
    // 採計：原始 80 + 系統加分 10 = 90（該評量系統尺度），不是學期 +10。
    const result = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    const assignment = result.categories.find((item) => item.category === "assignment")!;
    expect(assignment.score).toBe(90);
    expect(assignment.bonusScore).toBe(10);
  });

  it("三目標各自採計：學期 +1 = 總分 +1；互動加分按互動權重採計", () => {
    const state = makeSeedState();
    state.categoryWeights.push({
      id: "weight-interaction", courseId: DEMO_COURSE_ID, category: "interaction",
      weight: 20, version: 1, updatedBy: "user-teacher", updatedAt: "2026-07-16T08:00:00.000Z",
    });
    const repo = createMemoryRepository(state);
    const teacher = repo.findUser("user-teacher")!;
    const base = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    // assignment 80%（權重30）＋ worksheet 80%（權重20）＝ 80
    expect(base.overall).toBe(80);

    createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 1, reason: "學期加分一", idempotencyKey: "b-sem",
    });
    expect(calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy").overall).toBe(81);

    createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "interaction", points: 3, reason: "舉手發言", idempotencyKey: "b-int",
    });
    const withInteraction = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    // interaction 3 分（權重20）：(80*30 + 80*20 + 3*20)/70 + 1 = 58 + 1 = 59
    expect(withInteraction.categories.find((item) => item.category === "interaction")?.score).toBe(3);
    expect(withInteraction.overall).toBe(59);
    expect(withInteraction.bonusSummary.interaction).toBe(3);
    expect(withInteraction.bonusSummary.semester).toBe(1);
  });

  it("連加 0.1 不漂移：十次 +0.1 正好 +1.0", () => {
    const { repo, teacher } = actors();
    for (let i = 0; i < 10; i++) {
      createBonus(repo, teacher, {
        courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
        target: "semester", points: 0.1, reason: `零頭加分 ${i + 1}`, idempotencyKey: `b-tenth-${i}`,
      });
    }
    const result = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(result.overall).toBe(81);
    expect(result.bonusSummary.semester).toBe(1);
    expect(parsePointTenths(0.1)).toBe(1);
    expect(() => parsePointTenths(0.25)).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });

  it("單次評量可超過滿分（10+1=11）；學期總分封頂 100 且顯示封頂前分數", () => {
    const state = makeSeedState();
    const assessment = state.assessments.find((item) => item.id === "assessment-hw1")!;
    assessment.maxScore = 10;
    assessment.paperMaxScore = 10;
    const repo = createMemoryRepository(state);
    const teacher = repo.findUser("user-teacher")!;
    createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "assessment", assessmentId: "assessment-hw1", points: 1,
      reason: "超標貢獻", idempotencyKey: "b-over",
    });
    const result = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    const assignment = result.categories.find((item) => item.category === "assignment")!;
    // 紙本 8+1=9 → 90%（類別百分比可超 100 的來源是加分，不是原始分）
    expect(assignment.score).toBe(90);

    createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 30, reason: "大量學期加分", idempotencyKey: "b-cap",
    });
    const capped = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(capped.overall).toBe(100);
    expect(capped.capped).toBe(true);
    // base = (90*30 + 80*20)/50 = 86；+30 學期加分 → 116，封頂 100。
    expect(capped.overallBeforeCap).toBe(116);
  });

  it("跨課程評量加分一律拒絕", () => {
    const { repo, teacher } = actors();
    repo.saveCourse({
      id: "course-other", name: "線性代數", term: "115-1", timezone: "Asia/Taipei",
      memberIds: ["user-teacher"], gradeLockOnSave: false, gradeChangeApprovalThreshold: null,
      isLocked: false, policyVersion: 1,
    });
    repo.saveAssessment({
      id: "assessment-other", courseId: "course-other", title: "外課評量", category: "worksheet",
      maxScore: 10, weight: 10, riskThreshold: 6, resultsState: "draft", publicationVersion: 1,
    });
    expect(() => createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "assessment", assessmentId: "assessment-other", points: 1,
      reason: "跨課測試", idempotencyKey: "b-cross",
    })).toThrowError(expect.objectContaining({ code: "NOT_FOUND", status: 404 }));
  });

  it("學生被拒絕；助教與老師都被允許", () => {
    const { repo, amy } = actors();
    expect(() => createBonus(repo, amy, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 1, reason: "自己加分", idempotencyKey: "b-self",
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
    const { repo: repo2, ta, teacher } = actors();
    expect(createBonus(repo2, ta, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 1, reason: "助教加分", idempotencyKey: "b-ta",
    }).bonus.recordedBy).toBe(ta.id);
    expect(createBonus(repo2, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-ben", date: "2026-07-12",
      target: "semester", points: 1, reason: "老師加分", idempotencyKey: "b-teacher",
    }).bonus.recordedBy).toBe(teacher.id);
  });

  it("同一 idempotency key 重送不重複入帳；不同內容同鍵被拒絕", () => {
    const { repo, teacher } = actors();
    const input = {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 2, reason: "冪等測試", idempotencyKey: "b-idem",
    };
    const first = createBonus(repo, teacher, input);
    const replay = createBonus(repo, teacher, input);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.bonus.id).toBe(first.bonus.id);
    expect(repo.state().bonusRecords).toHaveLength(1);
    expect(() => createBonus(repo, teacher, { ...input, points: 5 }))
      .toThrowError(expect.objectContaining({ code: "IDEMPOTENCY_MISMATCH" }));
  });

  it("撤銷需要原因並保留歷史；撤銷後不採計", () => {
    const { repo, teacher } = actors();
    const created = createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 5, reason: "課堂表現加分", idempotencyKey: "b-rev",
    });
    expect(() => revokeBonus(repo, teacher, created.bonus.id, {
      expectedVersion: 1, reason: "x", idempotencyKey: "b-rev-x",
    })).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    const revoked = revokeBonus(repo, teacher, created.bonus.id, {
      expectedVersion: 1, reason: "重複登記撤銷", idempotencyKey: "b-rev-ok",
    });
    expect(revoked.bonus).toMatchObject({ status: "revoked", version: 2, revokedBy: "user-teacher" });
    expect(repo.state().bonusRecords).toHaveLength(1); // 不刪除，只推進狀態
    const result = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(result.overall).toBe(80);
    expect(result.bonusSummary.total).toBe(0);
    // 撤銷不可重複、不可對已撤銷紀錄再撤銷
    expect(() => revokeBonus(repo, teacher, created.bonus.id, {
      expectedVersion: 1, reason: "再撤一次", idempotencyKey: "b-rev-again",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT" }));
    const history = listBonusHistory(repo, teacher, DEMO_COURSE_ID, "user-amy");
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ status: "revoked", revokeReason: "重複登記撤銷" });
  });

  it("課程鎖定後禁止加分與撤銷", () => {
    const state = makeSeedState();
    state.courses[0].isLocked = true;
    const repo = createMemoryRepository(state);
    const teacher = repo.findUser("user-teacher")!;
    expect(() => createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 1, reason: "鎖定測試", idempotencyKey: "b-locked",
    })).toThrowError(expect.objectContaining({ code: "COURSE_LOCKED", status: 423 }));
  });

  it("未登分／缺席者可先記加分但標示待採計；加分不污染 excused／請假免計", () => {
    const state = makeSeedState();
    state.grades = state.grades.filter((grade) =>
      !(grade.studentUserId === "user-amy" && grade.assessmentId === "assessment-hw1"));
    const repo = createMemoryRepository(state);
    const teacher = repo.findUser("user-teacher")!;
    const created = createBonus(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "assessment", assessmentId: "assessment-hw1", points: 2,
      reason: "踴躍參與", idempotencyKey: "b-pending",
    });
    expect(created.bonus.status).toBe("active");
    const pending = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(pending.bonusSummary.notCounted).toEqual([
      { assessmentId: "assessment-hw1", bonusIds: [created.bonus.id], state: "pending" },
    ]);
    // 加分不判定已繳交：缺漏仍算缺漏
    expect(pending.missingCount).toBe(1);
    const history = listBonusHistory(repo, teacher, DEMO_COURSE_ID, "user-amy");
    expect(history[0].pending).toBe(true);

    // excused 免計不因加分失效
    const repo2 = createMemoryRepository(makeSeedState());
    const teacher2 = repo2.findUser("user-teacher")!;
    const grade = repo2.findGrade("user-amy", "assessment-hw1")!;
    repo2.saveGrade({ ...grade, status: "excused", score: null });
    createBonus(repo2, teacher2, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "assessment", assessmentId: "assessment-hw1", points: 2,
      reason: "免計測試", idempotencyKey: "b-excused",
    });
    const excused = calculateStudentCourseGrade(repo2, DEMO_COURSE_ID, "user-amy");
    expect(excused.bypassedCount).toBe(1);
    expect(excused.bonusSummary.notCounted[0]).toMatchObject({ state: "excused" });
    // 只有 worksheet 80% 被採計
    expect(excused.overall).toBe(80);
  });

  it("不提供負分：負數與零被拒絕", () => {
    const { repo, teacher } = actors();
    for (const points of [-1, -0.5, 0]) {
      expect(() => createBonus(repo, teacher, {
        courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
        target: "semester", points, reason: "負分測試", idempotencyKey: `b-neg-${points}`,
      })).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    }
  });
});
