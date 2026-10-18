import { createHash, randomUUID } from "node:crypto";
import type { Repository } from "@/lib/repository/repository";
import type { Assessment, Grade, GradeChangeRequest, User } from "./types";
import { authorizePaperWrite } from "@/lib/auth";
import { assertValidToken } from "./token";
import { errors } from "./errors";
import { paperScoreRange, scoreScale } from "./scale";

export interface GradeCommand {
  token: string;
  score: number;
  expectedVersion: number;
  confirmOverwrite: boolean;
  note?: string;
  idempotencyKey: string;
}

function fingerprint(command: GradeCommand): string {
  return createHash("sha256").update(JSON.stringify({
    token: command.token,
    score: command.score,
    expectedVersion: command.expectedVersion,
    confirmOverwrite: command.confirmOverwrite,
    note: command.note ?? "",
  })).digest("hex");
}

export function recordGrade(repo: Repository, actor: User, command: GradeCommand) {
  const token = assertValidToken(command.token);
  const paper = repo.findPaperByToken(token);
  if (!paper) throw errors.tokenNotFound();
  authorizePaperWrite(repo, actor, paper);
  if (paper.status !== "active") throw errors.tokenRevoked();

  const scope = `${actor.id}:${paper.id}:record-grade`;
  const requestFingerprint = fingerprint({ ...command, token });
  const existingRequest = repo.findIdempotency<ReturnType<typeof buildResult>>(scope, command.idempotencyKey);
  if (existingRequest) {
    if (existingRequest.fingerprint !== requestFingerprint) throw errors.idempotencyMismatch();
    return { ...existingRequest.response, idempotentReplay: true };
  }

  const course = repo.findCourse(paper.courseId);
  if (!course) throw errors.notFound("課程");
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });

  const assessment = repo.findAssessment(paper.assessmentId);
  if (!assessment) throw errors.notFound("評量");
  // 助教掃的是紙上的分數（學習單印 10 分），入帳要落到成績簿尺度（100 分制）。
  const scale = scoreScale(assessment);
  const range = paperScoreRange(assessment);
  if (!Number.isFinite(command.score) || command.score < 0 || command.score > range.max) {
    throw errors.validation(range.message);
  }
  const systemScore = scale.toSystem(command.score);

  const current = repo.findGrade(paper.studentUserId, paper.assessmentId);
  const currentVersion = current?.version ?? 0;
  if (current && !command.confirmOverwrite) {
    throw errors.overwriteRequired({
      current_score: current.score,
      current_status: current.status,
      current_version: current.version,
      last_actor_name: repo.findUser(current.updatedBy)?.displayName ?? "未知",
      last_written_at: current.updatedAt,
    });
  }
  if (command.expectedVersion !== currentVersion) {
    throw errors.versionConflict({
      current_score: current?.score ?? null,
      current_status: current?.status ?? "missing",
      current_version: currentVersion,
      last_actor_name: current ? repo.findUser(current.updatedBy)?.displayName ?? "未知" : null,
      last_written_at: current?.updatedAt ?? null,
    });
  }
  const reason = command.note?.trim() ?? "";
  if (current && reason.length < 3) {
    throw errors.validation("修改既有成績時必須填寫至少 3 個字的原因。");
  }

  if (current?.locked) {
    if (actor.role === "assistant") {
      return createPendingRequest(
        repo, actor, paper.courseId, current, systemScore, reason,
        "locked_grade_edit", scope, command.idempotencyKey, requestFingerprint, assessment,
      );
    }
    throw errors.gradeLocked({ grade_id: current.id, current_version: current.version });
  }

  const threshold = course.gradeChangeApprovalThreshold;
  if (current && actor.role === "assistant" && threshold != null && Math.abs(systemScore - (current.score ?? 0)) > threshold) {
    return createPendingRequest(
      repo, actor, paper.courseId, current, systemScore, reason,
      "threshold_exceeded", scope, command.idempotencyKey, requestFingerprint, assessment,
    );
  }

  const now = new Date().toISOString();
  const nextGrade: Grade = {
    id: current?.id ?? randomUUID(),
    studentUserId: paper.studentUserId,
    assessmentId: paper.assessmentId,
    score: systemScore,
    status: "normal",
    version: currentVersion + 1,
    updatedAt: now,
    updatedBy: actor.id,
    locked: course.gradeLockOnSave,
    lockedAt: course.gradeLockOnSave ? now : undefined,
  };
  repo.saveGrade(nextGrade);
  repo.appendAudit({
    id: randomUUID(),
    courseId: paper.courseId,
    actorId: actor.id,
    actorName: actor.displayName,
    action: current ? "grade.updated" : "grade.created",
    targetType: "grade",
    targetId: nextGrade.id,
    oldValue: current ? { score: current.score, status: current.status, version: current.version } : null,
    newValue: { score: systemScore, status: "normal", version: currentVersion + 1, paperScore: command.score, paperMaxScore: scale.paperMaxScore },
    note: command.note ?? (current ? "兩階段掃描覆寫" : "兩階段掃描登分"),
    createdAt: now,
  });

  const response = buildResult(nextGrade, assessment);
  repo.saveIdempotency({ scope, key: command.idempotencyKey, fingerprint: requestFingerprint, response });
  return { ...response, idempotentReplay: false };
}

function createPendingRequest(
  repo: Repository,
  actor: User,
  courseId: string,
  current: Grade,
  newScore: number,
  reason: string,
  requestType: GradeChangeRequest["requestType"],
  scope: string,
  idempotencyKey: string,
  requestFingerprint: string,
  assessment: Assessment,
) {
  const pending = repo.state().gradeChangeRequests.find((item) => item.gradeId === current.id && item.status === "pending");
  if (pending) throw errors.pendingRequestExists({ request_id: pending.id, grade_id: current.id });
  const now = new Date().toISOString();
  const request: GradeChangeRequest = {
    id: randomUUID(), gradeId: current.id, courseId, requestedBy: actor.id,
    oldScore: current.score, oldStatus: current.status, newScore, newStatus: "normal",
    reason, requestType, status: "pending", gradeVersion: current.version, createdAt: now,
  };
  repo.saveGradeChangeRequest(request);
  repo.appendAudit({
    id: randomUUID(), courseId, actorId: actor.id, actorName: actor.displayName,
    action: "grade.change_requested", targetType: "grade", targetId: current.id,
    oldValue: { score: current.score, status: current.status, version: current.version, locked: current.locked },
    newValue: { requestedScore: newScore, requestType, requestId: request.id },
    note: reason, createdAt: now,
  });
  const response = buildResult(current, assessment, request);
  repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint: requestFingerprint, response });
  return { ...response, idempotentReplay: false };
}

function buildResult(grade: Grade, assessment: Assessment, request?: GradeChangeRequest) {
  return {
    outcome: request ? "pending_approval" as const : "written" as const,
    grade: {
      id: grade.id,
      score: grade.score,
      maxScore: assessment.maxScore,
      paperMaxScore: scoreScale(assessment).paperMaxScore,
      scoreScaleMapped: scoreScale(assessment).mapped,
      status: grade.status,
      version: grade.version,
      updatedAt: grade.updatedAt,
      locked: grade.locked,
    },
    pendingRequest: request ? {
      id: request.id,
      requestType: request.requestType,
      status: request.status,
      requestedScore: request.newScore,
      gradeVersion: request.gradeVersion,
    } : null,
  };
}
