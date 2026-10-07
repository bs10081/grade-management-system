import { describe, expect, it } from "vitest";
import {
  createMakeupAssessment,
  listAcademicOperations,
  publicationPreview,
  recordAttendance,
  setAssessmentPublication,
} from "@/lib/domain/academic-policy-service";
import {
  getCourseGovernance,
  unlockGrade,
  updateCourseGovernance,
} from "@/lib/domain/grade-governance-service";
import { recordGrade } from "@/lib/domain/grade-service";
import {
  createDiscrepancyReport,
  listDiscrepancyReports,
  resolveDiscrepancyReport,
} from "@/lib/domain/discrepancy-service";
import { listTemplates } from "@/lib/domain/template-service";
import { tokenFromBody } from "@/lib/domain/token";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

function actors() {
  const repo = createMemoryRepository(makeSeedState());
  return {
    repo,
    teacher: repo.findUser("user-teacher")!,
    ta: repo.findUser("user-ta")!,
    student: repo.findUser("user-amy")!,
  };
}

describe("assistant authority equals teacher authority for grade management", () => {
  it("lets an assistant record a grade, unlock it, and resolve a discrepancy", () => {
    const { repo, teacher, ta, student } = actors();
    updateCourseGovernance(repo, teacher, DEMO_COURSE_ID, {
      expectedVersion: 1, gradeLockOnSave: true, gradeChangeApprovalThreshold: null,
      isLocked: false, reason: "設定寫入後鎖定",
    });

    const recorded = recordGrade(repo, ta, {
      token: tokenFromBody("Q5X9CV2JRL"), score: 7, expectedVersion: 0,
      confirmOverwrite: false, idempotencyKey: "ta-write",
    });
    expect(recorded.grade).toMatchObject({ score: 7, version: 1, locked: true });

    const report = createDiscrepancyReport(
      repo, student, tokenFromBody("7K9M3QW2XA"), 9, "紙本為 9", "student-report",
    ).report;
    expect(listDiscrepancyReports(repo, ta, DEMO_COURSE_ID)[0].status).toBe("open");
    expect(resolveDiscrepancyReport(repo, ta, report.id, "resolved", "已與紙本核對一致").resolvedBy).toBe(ta.id);

    const unlocked = unlockGrade(repo, ta, recorded.grade.id, 1, "助教複核後解鎖");
    expect(unlocked).toMatchObject({ changed: true, grade: { locked: false, version: 2 } });
    expect(repo.state().auditEvents.map((item) => item.actorId)).toContain(ta.id);
  });

  it("lets an assistant record attendance, list operations, and list templates", () => {
    const { repo, ta } = actors();
    const { record } = recordAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-10",
      recordType: "leave", note: "助教登記病假", idempotencyKey: "ta-attendance",
    });
    expect(record.recordType).toBe("leave");

    const operations = listAcademicOperations(repo, ta, DEMO_COURSE_ID);
    expect(operations.assessments.length).toBeGreaterThan(0);
    expect(operations.students.length).toBe(4);
    expect(listTemplates(repo, ta, DEMO_COURSE_ID).length).toBeGreaterThan(0);
  });

  it("keeps policy levers teacher-only: governance read, publication, makeup", () => {
    const { repo, ta, teacher } = actors();
    expect(() => getCourseGovernance(repo, ta, DEMO_COURSE_ID))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));

    const assessment = repo.findAssessment("assessment-hw1")!;
    repo.saveAssessment({
      ...assessment, resultsState: "draft", resultsPublishedAt: undefined,
      resultsPublishedBy: undefined, publicationVersion: 2,
    });
    const draft = repo.findAssessment("assessment-hw1")!;
    const preview = publicationPreview(repo, ta, draft.id);
    expect(preview.gradeCount).toBe(3);
    expect(() => setAssessmentPublication(repo, ta, draft.id, {
      publish: true, expectedVersion: draft.publicationVersion, previewChecksum: preview.checksum,
      reason: "助教嘗試公布", idempotencyKey: "ta-publish",
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));

    expect(setAssessmentPublication(repo, teacher, draft.id, {
      publish: true, expectedVersion: draft.publicationVersion, previewChecksum: preview.checksum,
      reason: "老師公布", idempotencyKey: "teacher-publish",
    }).assessment).toMatchObject({ resultsState: "published", publicationVersion: 3 });

    const quiz = repo.findAssessment("assessment-quiz1")!;
    repo.saveAssessment({ ...quiz, category: "midterm", assessmentDate: "2026-06-01" });
    expect(() => createMakeupAssessment(repo, ta, quiz.id, {
      title: "助教補考", assessmentDate: "2026-06-10", scorePolicy: "replace", idempotencyKey: "ta-makeup",
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});
