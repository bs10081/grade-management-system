import { describe, expect, it } from "vitest";
import { recordGrade } from "@/lib/domain/grade-service";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";
import {
  getCourseGovernance,
  reviewGradeChangeRequest,
  unlockGrade,
  updateCourseGovernance,
} from "@/lib/domain/grade-governance-service";
import { tokenFromBody } from "@/lib/domain/token";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

const davidPaper = tokenFromBody("Q5X9CV2JRL");
const amyPaper = tokenFromBody("7K9M3QW2XA");

function setPolicy(input: {
  gradeLockOnSave?: boolean;
  gradeChangeApprovalThreshold?: number | null;
  isLocked?: boolean;
}) {
  const repo = createMemoryRepository(makeSeedState());
  const teacher = repo.findUser("user-teacher")!;
  updateCourseGovernance(repo, teacher, DEMO_COURSE_ID, {
    expectedVersion: 1,
    gradeLockOnSave: input.gradeLockOnSave ?? false,
    gradeChangeApprovalThreshold: input.gradeChangeApprovalThreshold ?? null,
    isLocked: input.isLocked ?? false,
    reason: "設定測試政策",
  });
  return { repo, teacher, ta: repo.findUser("user-ta")! };
}

describe("grade governance", () => {
  it("blocks all grade writes while the course is locked", () => {
    const { repo, ta } = setPolicy({ isLocked: true });
    expect(() => recordGrade(repo, ta, {
      token: davidPaper, score: 8, expectedVersion: 0, confirmOverwrite: false,
      idempotencyKey: "locked-course-write",
    })).toThrowError(expect.objectContaining({ code: "COURSE_LOCKED", status: 423 }));
    expect(repo.findGrade("user-david", "assessment-hw1")).toBeUndefined();
  });

  it("queues an assistant change above the threshold without changing the grade", () => {
    const { repo, ta } = setPolicy({ gradeChangeApprovalThreshold: 2 });
    const command = {
      token: amyPaper, score: 4, expectedVersion: 1, confirmOverwrite: true,
      note: "紙本複核後更正", idempotencyKey: "threshold-request-1",
    };
    const result = recordGrade(repo, ta, command);
    expect(result).toMatchObject({
      outcome: "pending_approval",
      grade: { score: 8, version: 1 },
      pendingRequest: { requestType: "threshold_exceeded", requestedScore: 4, gradeVersion: 1 },
      idempotentReplay: false,
    });
    expect(repo.findGrade("user-amy", "assessment-hw1")).toMatchObject({ score: 8, version: 1 });
    expect(repo.state().gradeChangeRequests).toHaveLength(1);
    expect(repo.state().auditEvents.at(-1)?.action).toBe("grade.change_requested");
    expect(getTeacherDashboard(repo, repo.findUser("user-teacher")!, DEMO_COURSE_ID).summary.pendingGradeChanges).toBe(1);

    expect(recordGrade(repo, ta, command).idempotentReplay).toBe(true);
    expect(repo.state().gradeChangeRequests).toHaveLength(1);
    expect(() => recordGrade(repo, ta, { ...command, idempotencyKey: "threshold-request-2" }))
      .toThrowError(expect.objectContaining({ code: "PENDING_REQUEST_EXISTS", status: 409 }));
  });

  it("applies a pending change only after teacher approval and replays safely", () => {
    const { repo, teacher, ta } = setPolicy({ gradeChangeApprovalThreshold: 2 });
    const pending = recordGrade(repo, ta, {
      token: amyPaper, score: 4, expectedVersion: 1, confirmOverwrite: true,
      note: "紙本複核後更正", idempotencyKey: "approval-request",
    }).pendingRequest!;
    const approved = reviewGradeChangeRequest(
      repo, teacher, pending.id, "approved", "核准紙本更正", "approve-request-1",
    );
    expect(approved).toMatchObject({
      request: { status: "approved" },
      grade: { score: 4, version: 2 },
      idempotentReplay: false,
    });
    expect(repo.state().auditEvents.at(-1)?.action).toBe("grade.change_approved");
    expect(reviewGradeChangeRequest(
      repo, teacher, pending.id, "approved", "核准紙本更正", "approve-request-1",
    ).idempotentReplay).toBe(true);
  });

  it("supersedes an approval request when the grade version has drifted", () => {
    const { repo, teacher, ta } = setPolicy({ gradeChangeApprovalThreshold: 2 });
    const pending = recordGrade(repo, ta, {
      token: amyPaper, score: 4, expectedVersion: 1, confirmOverwrite: true,
      note: "紙本複核後更正", idempotencyKey: "drift-request",
    }).pendingRequest!;
    const grade = repo.findGrade("user-amy", "assessment-hw1")!;
    repo.saveGrade({ ...grade, score: 7, version: 2, updatedAt: new Date().toISOString() });

    const result = reviewGradeChangeRequest(
      repo, teacher, pending.id, "approved", "版本變更後複核", "drift-review",
    );
    expect(result).toMatchObject({ request: { status: "superseded" }, grade: { score: 7, version: 2 } });
    expect(repo.state().auditEvents.at(-1)?.action).toBe("grade.change_superseded");
  });

  it("locks saved grades and requires a teacher unlock before direct edits", () => {
    const { repo, teacher, ta } = setPolicy({ gradeLockOnSave: true });
    const created = recordGrade(repo, ta, {
      token: davidPaper, score: 7, expectedVersion: 0, confirmOverwrite: false,
      idempotencyKey: "lock-on-save",
    });
    expect(created.grade).toMatchObject({ score: 7, version: 1, locked: true });

    const pending = recordGrade(repo, ta, {
      token: davidPaper, score: 8, expectedVersion: 1, confirmOverwrite: true,
      note: "助教發現輸入錯誤", idempotencyKey: "locked-grade-request",
    });
    expect(pending).toMatchObject({
      outcome: "pending_approval",
      pendingRequest: { requestType: "locked_grade_edit" },
    });
    expect(() => recordGrade(repo, teacher, {
      token: davidPaper, score: 9, expectedVersion: 1, confirmOverwrite: true,
      note: "老師直接修改測試", idempotencyKey: "teacher-locked-write",
    })).toThrowError(expect.objectContaining({ code: "GRADE_LOCKED", status: 423 }));

    const unlocked = unlockGrade(repo, teacher, created.grade.id, 1, "紙本複核後解鎖");
    expect(unlocked).toMatchObject({ changed: true, grade: { locked: false, version: 2 } });
    expect(repo.state().auditEvents.at(-1)?.action).toBe("grade.unlocked");
  });

  it("uses an optimistic policy version and restricts policy access to teachers", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const ta = repo.findUser("user-ta")!;
    expect(getCourseGovernance(repo, teacher, DEMO_COURSE_ID)).toMatchObject({ policyVersion: 1 });
    expect(() => updateCourseGovernance(repo, teacher, DEMO_COURSE_ID, {
      expectedVersion: 0, gradeLockOnSave: false, gradeChangeApprovalThreshold: null,
      isLocked: false, reason: "使用過期版本",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT", status: 409 }));
    expect(() => getCourseGovernance(repo, ta, DEMO_COURSE_ID))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});
