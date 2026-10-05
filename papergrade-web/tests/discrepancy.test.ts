import { describe, expect, it } from "vitest";
import {
  createDiscrepancyReport,
  listDiscrepancyReports,
  resolveDiscrepancyReport,
} from "@/lib/domain/discrepancy-service";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";
import { tokenFromBody } from "@/lib/domain/token";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

describe("student grade discrepancy workflow", () => {
  it("lets only the owner report a mismatch without changing the grade", () => {
    const repo = createMemoryRepository(makeSeedState());
    const amy = repo.findUser("user-amy")!;
    const token = tokenFromBody("7K9M3QW2XA");
    const result = createDiscrepancyReport(repo, amy, token, 9, "紙本右上角紅字為 9", "report-1");
    expect(result.report).toMatchObject({ physicalScore: 9, systemScore: 8, gradeVersion: 1, status: "open" });
    expect(repo.findGrade("user-amy", "assessment-hw1")?.score).toBe(8);
    expect(repo.state().auditEvents[0]).toMatchObject({ action: "discrepancy.created", actorId: amy.id });

    expect(() => createDiscrepancyReport(repo, repo.findUser("user-ben")!, token, 9, "越權", "foreign-report"))
      .toThrowError(expect.objectContaining({ code: "TOKEN_NOT_FOUND", status: 404 }));
    expect(() => createDiscrepancyReport(repo, amy, token, 8, "其實一致", "matching-report"))
      .toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });

  it("surfaces an open report in the data-integrity queue without changing academic risk", () => {
    const repo = createMemoryRepository(makeSeedState());
    const amy = repo.findUser("user-amy")!;
    const teacher = repo.findUser("user-teacher")!;
    const beforeRisk = getTeacherDashboard(repo, teacher, DEMO_COURSE_ID)
      .students.find((row) => row.student.id === amy.id)?.risk;
    const created = createDiscrepancyReport(
      repo, amy, tokenFromBody("7K9M3QW2XA"), 9, "請協助核對", "report-2",
    );
    const dashboard = getTeacherDashboard(repo, teacher, DEMO_COURSE_ID);
    expect(dashboard.summary.openDiscrepancies).toBe(1);
    expect(dashboard.students.find((row) => row.student.id === amy.id)?.risk).toBe(beforeRisk);
    expect(dashboard.students.find((row) => row.student.id === amy.id)?.dataIntegrityReasons)
      .toContain("有 1 件成績差異待處理");
    expect(listDiscrepancyReports(repo, teacher, DEMO_COURSE_ID)).toHaveLength(1);

    const resolved = resolveDiscrepancyReport(repo, teacher, created.report.id, "resolved", "查核紙本後已另行更正成績");
    expect(resolved).toMatchObject({ status: "resolved", resolvedBy: teacher.id });
    expect(repo.state().auditEvents.map((item) => item.action)).toEqual([
      "discrepancy.created", "discrepancy.resolved",
    ]);
  });
});
