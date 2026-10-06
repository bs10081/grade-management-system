import { describe, expect, it } from "vitest";
import { createMemoryRepository } from "@/lib/repository/memory";
import { makeSeedState } from "@/lib/repository/seed";
import { recordGrade } from "@/lib/domain/grade-service";
import { createDiscrepancyReport } from "@/lib/domain/discrepancy-service";
import { resolvePaper } from "@/lib/domain/paper-service";
import { getGradingList } from "@/lib/domain/grading-list-service";
import { applyTemplate, createTemplate } from "@/lib/domain/template-service";
import { paperScoreRange, scoreScale } from "@/lib/domain/scale";
import { tokenFromBody } from "@/lib/domain/token";
import type { DatabaseState } from "@/lib/domain/types";

const davidPaper = tokenFromBody("Q5X9CV2JRL");
const amyPaper = tokenFromBody("7K9M3QW2XA");

/** 學習單印 10 分、成績簿記 100 分的評量（第 5 週的真實形態）。 */
function paperScaledState(): DatabaseState {
  const state = makeSeedState();
  const assessment = state.assessments.find((item) => item.id === "assessment-hw1")!;
  assessment.maxScore = 100;
  assessment.paperMaxScore = 10;
  assessment.riskThreshold = 60;
  state.grades = [];
  return state;
}

describe("紙本尺度 ↔ 系統尺度映射", () => {
  it("缺省紙本尺度時換算是恆等（既有評量行為不變）", () => {
    const scale = scoreScale({ maxScore: 20, paperMaxScore: undefined });
    expect(scale.mapped).toBe(false);
    expect(scale.paperMaxScore).toBe(20);
    expect(scale.toSystem(16)).toBe(16);
    expect(scale.toPaper(16)).toBe(16);
    expect(paperScoreRange({ maxScore: 20 }).message).toBe("成績必須介於 0 與 20 之間。");
  });

  it("助教掃紙本 8 分，入帳為系統 80 分", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    const result = recordGrade(repo, ta, {
      token: davidPaper, score: 8, expectedVersion: 0, confirmOverwrite: false,
      idempotencyKey: "paper-scale-8",
    });
    expect(result.grade.score).toBe(80);
    expect(result.grade.maxScore).toBe(100);
    expect(result.grade.paperMaxScore).toBe(10);
    expect(result.grade.scoreScaleMapped).toBe(true);
    expect(repo.findGrade("user-david", "assessment-hw1")?.score).toBe(80);
  });

  it("audit 同時留下紙本分數與紙本滿分", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    recordGrade(repo, ta, { token: davidPaper, score: 8, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "audit-scale" });
    expect(repo.state().auditEvents[0].newValue).toMatchObject({
      score: 80, paperScore: 8, paperMaxScore: 10,
    });
  });

  it("輸入界線是紙本滿分，超過即拒絕", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    expect(() => recordGrade(repo, ta, {
      token: davidPaper, score: 11, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "over-paper-max",
    })).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 400 }));
    expect(repo.findGrade("user-david", "assessment-hw1")).toBeUndefined();
  });

  it("紙本 0 分與滿分邊界落到系統 0 與 100", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    expect(recordGrade(repo, ta, { token: davidPaper, score: 0, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "zero" }).grade.score).toBe(0);
    expect(recordGrade(repo, ta, { token: amyPaper, score: 10, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "full" }).grade.score).toBe(100);
  });

  it("改分閾值以系統尺度比較（紙本 1 分差＝系統 10 分差）", () => {
    const state = paperScaledState();
    state.courses[0].gradeChangeApprovalThreshold = 5;
    const repo = createMemoryRepository(state);
    const ta = repo.findUser("user-ta")!;
    recordGrade(repo, ta, { token: davidPaper, score: 8, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "base-8" });
    const result = recordGrade(repo, ta, {
      token: davidPaper, score: 7, expectedVersion: 1, confirmOverwrite: true,
      note: "紙本複核後調整", idempotencyKey: "drop-1",
    });
    expect(result.outcome).toBe("pending_approval");
    expect(result.pendingRequest?.requestType).toBe("threshold_exceeded");
    expect(result.grade.score).toBe(80);
  });

  it("紙本分數換算後與系統成績一致時不建立差異回報", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    const amy = repo.findUser("user-amy")!;
    recordGrade(repo, ta, { token: amyPaper, score: 8, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "amy-8" });
    expect(() => createDiscrepancyReport(repo, amy, amyPaper, 8, "核對", "disc-match"))
      .toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    expect(repo.state().discrepancyReports).toHaveLength(0);
  });

  it("紙本分數與系統成績不一致時以紙本尺度記錄回報", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    const amy = repo.findUser("user-amy")!;
    recordGrade(repo, ta, { token: amyPaper, score: 8, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "amy-8-b" });
    const { report } = createDiscrepancyReport(repo, amy, amyPaper, 9, "右上角紅字 9 分", "disc-mismatch");
    expect(report.physicalScore).toBe(9);
    expect(report.systemScore).toBe(80);
    expect(report.assessment.paperMaxScore).toBe(10);
  });

  it("紙本滿分以上的實體分數被拒絕", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    const amy = repo.findUser("user-amy")!;
    recordGrade(repo, ta, { token: amyPaper, score: 8, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "amy-8-c" });
    expect(() => createDiscrepancyReport(repo, amy, amyPaper, 90, "誤輸入", "disc-over"))
      .toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });

  it("紙本視角與登分清單都暴露紙本滿分", () => {
    const repo = createMemoryRepository(paperScaledState());
    const ta = repo.findUser("user-ta")!;
    const view = resolvePaper(repo, ta, davidPaper);
    expect(view.assessment).toMatchObject({ maxScore: 100, paperMaxScore: 10 });
    const list = getGradingList(repo, ta, view.course.id, "assessment-hw1");
    expect(list.selected).toMatchObject({ maxScore: 100, paperMaxScore: 10 });
  });

  it("套用範本時紙本尺度跟著帶入評量", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const template = createTemplate(repo, teacher, "course-management-2026", {
      name: "每週學習單", description: "印 10 分、記 100 分", assessmentTitle: "第 6 週學習單",
      category: "worksheet", maxScore: 100, paperMaxScore: 10, weight: 1, riskThreshold: 60,
    });
    const { assessment } = applyTemplate(repo, teacher, template.id, 1, "apply-week6");
    expect(assessment.maxScore).toBe(100);
    expect(assessment.paperMaxScore).toBe(10);
  });
});
