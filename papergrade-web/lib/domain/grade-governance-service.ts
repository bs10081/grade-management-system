import { createHash, randomUUID } from "node:crypto";
import { requireStaff, requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import type { Course, Grade, GradeChangeRequest, User } from "./types";
import { errors } from "./errors";

export interface CourseGovernanceInput {
  expectedVersion: number;
  gradeLockOnSave: boolean;
  gradeChangeApprovalThreshold: number | null;
  isLocked: boolean;
  reason: string;
}

function staffCourse(repo: Repository, actor: User, courseId: string): Course {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}

function teacherCourse(repo: Repository, actor: User, courseId: string): Course {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}


export function getCourseGovernance(repo: Repository, actor: User, courseId: string) {
  const course = teacherCourse(repo, actor, courseId);
  return governanceView(repo, course);
}

export function updateCourseGovernance(
  repo: Repository,
  actor: User,
  courseId: string,
  input: CourseGovernanceInput,
) {
  const course = teacherCourse(repo, actor, courseId);
  if (course.policyVersion !== input.expectedVersion) {
    throw errors.versionConflict({ entity: "course_policy", current_version: course.policyVersion });
  }
  if (course.isLocked && input.isLocked) throw errors.courseLocked({ course_id: course.id });
  if (input.gradeChangeApprovalThreshold != null &&
      (!Number.isFinite(input.gradeChangeApprovalThreshold) || input.gradeChangeApprovalThreshold < 0)) {
    throw errors.validation("改分送審門檻必須是大於等於 0 的數值或留空。");
  }
  const reason = input.reason.trim();
  if (reason.length < 3) throw errors.validation("政策變更原因至少需要 3 個字。");
  const now = new Date().toISOString();
  const updated: Course = {
    ...course,
    gradeLockOnSave: input.gradeLockOnSave,
    gradeChangeApprovalThreshold: input.gradeChangeApprovalThreshold,
    isLocked: input.isLocked,
    lockedAt: input.isLocked ? (course.lockedAt ?? now) : undefined,
    lockedBy: input.isLocked ? (course.lockedBy ?? actor.id) : undefined,
    policyVersion: course.policyVersion + 1,
  };
  repo.saveCourse(updated);
  repo.appendAudit({
    id: randomUUID(), courseId, actorId: actor.id, actorName: actor.displayName,
    action: input.isLocked !== course.isLocked
      ? (input.isLocked ? "course.locked" : "course.unlocked")
      : "course.grade_policy_updated",
    targetType: "course", targetId: course.id,
    oldValue: governanceSnapshot(course), newValue: governanceSnapshot(updated),
    note: reason, createdAt: now,
  });
  return governanceView(repo, updated);
}

export function listGradeChangeRequests(repo: Repository, actor: User, courseId: string) {
  teacherCourse(repo, actor, courseId);
  return repo.state().gradeChangeRequests
    .filter((item) => item.courseId === courseId)
    .slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((item) => requestView(repo, item));
}

export function reviewGradeChangeRequest(
  repo: Repository,
  actor: User,
  requestId: string,
  decision: "approved" | "rejected",
  reviewNote: string,
  idempotencyKey: string,
) {
  requireTeacher(actor);
  const request = repo.state().gradeChangeRequests.find((item) => item.id === requestId);
  if (!request) throw errors.notFound("改分申請");
  const course = teacherCourse(repo, actor, request.courseId);
  const note = reviewNote.trim();
  if (note.length < 3) throw errors.validation("審核說明至少需要 3 個字。");
  const scope = `${actor.id}:${request.id}:review-grade-change`;
  const fingerprint = createHash("sha256").update(`${request.id}\0${decision}\0${note}`).digest("hex");
  const prior = repo.findIdempotency<ReturnType<typeof reviewResult>>(scope, idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    return { ...prior.response, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id });
  if (request.status !== "pending") {
    throw errors.versionConflict({ entity: "grade_change_request", current_status: request.status });
  }
  const grade = repo.findGradeById(request.gradeId);
  if (!grade) throw errors.notFound("成績");
  const now = new Date().toISOString();

  if (decision === "approved" && grade.version !== request.gradeVersion) {
    const superseded: GradeChangeRequest = {
      ...request, status: "superseded", reviewedBy: actor.id, reviewedAt: now,
      reviewNote: `版本已由 v${request.gradeVersion} 變更為 v${grade.version}；${note}`,
    };
    repo.saveGradeChangeRequest(superseded);
    repo.appendAudit({
      id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
      action: "grade.change_superseded", targetType: "grade", targetId: grade.id,
      oldValue: { requestId: request.id, gradeVersion: request.gradeVersion },
      newValue: { status: "superseded", currentGradeVersion: grade.version },
      note, createdAt: now,
    });
    const response = reviewResult(repo, superseded, grade);
    repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint, response });
    return { ...response, idempotentReplay: false };
  }

  let resultingGrade = grade;
  if (decision === "approved") {
    resultingGrade = {
      ...grade,
      score: request.newScore,
      status: request.newStatus,
      version: grade.version + 1,
      updatedAt: now,
      updatedBy: actor.id,
      locked: grade.locked || course.gradeLockOnSave,
      lockedAt: grade.locked || course.gradeLockOnSave ? (grade.lockedAt ?? now) : undefined,
    };
    repo.saveGrade(resultingGrade);
  }
  const reviewed: GradeChangeRequest = {
    ...request, status: decision, reviewedBy: actor.id, reviewedAt: now, reviewNote: note,
  };
  repo.saveGradeChangeRequest(reviewed);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: `grade.change_${decision}`, targetType: "grade", targetId: grade.id,
    oldValue: { score: grade.score, status: grade.status, version: grade.version, requestId: request.id },
    newValue: decision === "approved"
      ? { score: resultingGrade.score, status: resultingGrade.status, version: resultingGrade.version, requestId: request.id }
      : { requestStatus: "rejected", requestId: request.id },
    note, createdAt: now,
  });
  const response = reviewResult(repo, reviewed, resultingGrade);
  repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint, response });
  return { ...response, idempotentReplay: false };
}

export function unlockGrade(
  repo: Repository,
  actor: User,
  gradeId: string,
  expectedVersion: number,
  reason: string,
) {
  requireStaff(actor);
  const grade = repo.findGradeById(gradeId);
  if (!grade) throw errors.notFound("成績");
  const assessment = repo.findAssessment(grade.assessmentId);
  if (!assessment) throw errors.notFound("評量");
  const course = staffCourse(repo, actor, assessment.courseId);
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id });
  if (grade.version !== expectedVersion) {
    throw errors.versionConflict({ entity: "grade", current_version: grade.version });
  }
  if (!grade.locked) return { grade: gradeView(grade), changed: false };
  const note = reason.trim();
  if (note.length < 3) throw errors.validation("解鎖原因至少需要 3 個字。");
  const now = new Date().toISOString();
  const unlocked = {
    ...grade, locked: false, lockedAt: undefined,
    version: grade.version + 1, updatedAt: now, updatedBy: actor.id,
  };
  repo.saveGrade(unlocked);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "grade.unlocked", targetType: "grade", targetId: grade.id,
    oldValue: { locked: true, version: grade.version },
    newValue: { locked: false, version: unlocked.version },
    note, createdAt: now,
  });
  return { grade: gradeView(unlocked), changed: true };
}

function governanceSnapshot(course: Course) {
  return {
    gradeLockOnSave: course.gradeLockOnSave,
    gradeChangeApprovalThreshold: course.gradeChangeApprovalThreshold,
    isLocked: course.isLocked,
    lockedAt: course.lockedAt ?? null,
    lockedBy: course.lockedBy ?? null,
    policyVersion: course.policyVersion,
  };
}

function governanceView(repo: Repository, course: Course) {
  return {
    course: { id: course.id, name: course.name, term: course.term },
    ...governanceSnapshot(course),
    pendingRequestCount: repo.state().gradeChangeRequests.filter((item) =>
      item.courseId === course.id && item.status === "pending").length,
  };
}

function gradeView(grade: Grade) {
  return {
    id: grade.id, score: grade.score, status: grade.status, version: grade.version,
    locked: grade.locked, lockedAt: grade.lockedAt ?? null,
  };
}

function requestView(repo: Repository, request: GradeChangeRequest) {
  const grade = repo.findGradeById(request.gradeId);
  const student = grade ? repo.findUser(grade.studentUserId) : undefined;
  const assessment = grade ? repo.findAssessment(grade.assessmentId) : undefined;
  const requester = repo.findUser(request.requestedBy);
  return {
    ...request,
    student: { id: student?.id, displayName: student?.displayName, studentId: student?.studentId },
    assessment: { id: assessment?.id, title: assessment?.title, maxScore: assessment?.maxScore },
    requester: { id: requester?.id, displayName: requester?.displayName },
    currentGrade: grade ? gradeView(grade) : null,
  };
}

function reviewResult(repo: Repository, request: GradeChangeRequest, grade: Grade) {
  return { request: requestView(repo, request), grade: gradeView(grade) };
}
