import { createHash, randomUUID } from "node:crypto";
import { requireStaff } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import { errors } from "./errors";
import { scoreScale } from "./scale";
import { parsePointTenths, round2 } from "./decimal";
import type { BonusRecord, BonusTarget, User } from "./types";

/**
 * 課堂加分帳本（classroom bonus ledger）。
 *
 * 規則是硬性的：
 * - 加分永遠是獨立紀錄：不改 grades.score、不新增 interactionRecords、
 *   不判定已繳交、不填補缺漏、不讓 excused/void/請假免計失效。
 * - 三個目標：semester（加權算完直接 +1 = 總分 +1）、
 *   assessment（以**紙本尺度**輸入，入帳換算成系統尺度）、
 *   interaction（累加互動點數，再按互動權重採計）。
 * - 點數最多一位小數、必須為正；不提供負分（撤銷才是撤銷）。
 * - 老師與助教同權；必須填原因；課程鎖定後禁止變更；撤銷保留歷史。
 */

const BONUS_TARGETS: BonusTarget[] = ["semester", "assessment", "interaction"];

function staffCourse(repo: Repository, actor: User, courseId: string) {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}

function validDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
}

/** 加分可先記，但原始成績未登分／缺席時標示待採計（pending）。 */
function pendingForStudent(repo: Repository, studentUserId: string, assessmentId?: string) {
  if (!assessmentId) return false;
  const grade = repo.findGrade(studentUserId, assessmentId);
  if (!grade) return true;
  return grade.status === "missing" || grade.status === "absent";
}

export function createBonus(
  repo: Repository,
  actor: User,
  input: {
    courseId: string;
    studentUserId: string;
    date: string;
    target: string;
    assessmentId?: string;
    /** 使用者輸入點數：assessment＝紙本尺度，semester/interaction＝系統尺度。 */
    points: number;
    reason: string;
    idempotencyKey: string;
  },
) {
  const course = staffCourse(repo, actor, input.courseId);
  if (!BONUS_TARGETS.includes(input.target as BonusTarget)) {
    throw errors.validation(`不支援的加分目標：${input.target}`);
  }
  const target = input.target as BonusTarget;
  const student = repo.findUser(input.studentUserId);
  if (!student || student.role !== "student" || !course.memberIds.includes(student.id)) {
    throw errors.notFound("學生");
  }
  if (!validDate(input.date)) throw errors.validation("加分日期必須是有效的 YYYY-MM-DD。");
  const reason = input.reason.trim();
  if (reason.length < 3) throw errors.validation("加分原因至少需要 3 個字。");
  const tenths = parsePointTenths(input.points);

  let pointsSystem: number;
  let scaleSnapshot: Pick<BonusRecord, "paperMaxScore" | "systemMaxScore" | "assessmentId"> = {};
  if (target === "assessment") {
    if (!input.assessmentId) throw errors.validation("指定評量加分必須綁定一個評量。");
    const assessment = repo.findAssessment(input.assessmentId);
    // 跨課程的評量一律拒絕（回 notFound，避免洩漏其他課程的評量存在性）。
    if (!assessment || assessment.courseId !== course.id) throw errors.notFound("評量");
    const scale = scoreScale(assessment);
    // 紙本尺度輸入 → 系統尺度入帳；單筆紙本加分不得超過該評量紙本滿分。
    if (tenths > scale.paperMaxScore * 10) {
      throw errors.validation(`指定評量加分（紙本尺度）不得超過該評量紙本滿分 ${scale.paperMaxScore}。`);
    }
    pointsSystem = round2((tenths / 10) * (scale.systemMaxScore / scale.paperMaxScore));
    scaleSnapshot = {
      assessmentId: assessment.id,
      paperMaxScore: scale.paperMaxScore,
      systemMaxScore: scale.systemMaxScore,
    };
  } else {
    if (input.assessmentId) throw errors.validation("只有指定評量加分可以綁定評量。");
    pointsSystem = round2(tenths / 10);
  }

  const scope = `${actor.id}:${course.id}:bonus`;
  const fingerprint = createHash("sha256").update(
    [student.id, input.date, target, scaleSnapshot.assessmentId ?? "",
      String(tenths), reason].join("\0"),
  ).digest("hex");
  const prior = repo.findIdempotency<{ bonusId: string }>(scope, input.idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    const existing = repo.findBonusById(prior.response.bonusId);
    if (existing) return { bonus: existing, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });

  const now = new Date().toISOString();
  const record: BonusRecord = {
    id: randomUUID(),
    courseId: course.id,
    studentUserId: student.id,
    date: input.date,
    target,
    ...scaleSnapshot,
    pointsPaper: round2(tenths / 10),
    pointsSystem,
    reason,
    status: "active",
    recordedBy: actor.id,
    createdAt: now,
    version: 1,
  };
  repo.saveBonus(record);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "bonus.created", targetType: "bonus", targetId: record.id,
    oldValue: null,
    newValue: {
      studentUserId: student.id, date: record.date, target: record.target,
      assessmentId: record.assessmentId ?? null,
      pointsPaper: record.pointsPaper, pointsSystem: record.pointsSystem,
      paperMaxScore: record.paperMaxScore ?? null, systemMaxScore: record.systemMaxScore ?? null,
    },
    note: reason, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response: { bonusId: record.id } });
  return { bonus: record, idempotentReplay: false };
}

export function revokeBonus(
  repo: Repository,
  actor: User,
  bonusId: string,
  input: { expectedVersion: number; reason: string; idempotencyKey: string },
) {
  const existing = repo.findBonusById(bonusId);
  if (!existing) throw errors.notFound("加分紀錄");
  const course = staffCourse(repo, actor, existing.courseId);
  const reason = input.reason.trim();
  if (reason.length < 3) throw errors.validation("撤銷原因至少需要 3 個字。");
  const scope = `${actor.id}:${course.id}:bonus-revoke`;
  const fingerprint = createHash("sha256").update(`${existing.id}\0${input.expectedVersion}\0${reason}`).digest("hex");
  const prior = repo.findIdempotency<{ bonusId: string }>(scope, input.idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    const replay = repo.findBonusById(prior.response.bonusId);
    if (replay) return { bonus: replay, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });
  if (existing.status === "revoked") {
    throw errors.versionConflict({ entity: "bonus", current_status: existing.status });
  }
  if (existing.version !== input.expectedVersion) {
    throw errors.versionConflict({ entity: "bonus", current_version: existing.version });
  }
  const now = new Date().toISOString();
  const revoked: BonusRecord = {
    ...existing,
    status: "revoked",
    revokedBy: actor.id,
    revokedAt: now,
    revokeReason: reason,
    version: existing.version + 1,
  };
  repo.saveBonus(revoked);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "bonus.revoked", targetType: "bonus", targetId: revoked.id,
    oldValue: { status: existing.status, version: existing.version },
    newValue: { status: revoked.status, version: revoked.version },
    note: reason, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response: { bonusId: revoked.id } });
  return { bonus: revoked, idempotentReplay: false };
}

/** 該生在該課程的有效加分（已撤銷的不採計，但 listBonusHistory 仍可見）。 */
export function activeBonusesForStudent(repo: Repository, courseId: string, studentUserId: string): BonusRecord[] {
  return repo.state().bonusRecords.filter((item) =>
    item.courseId === courseId && item.studentUserId === studentUserId && item.status === "active");
}

export function listBonusHistory(repo: Repository, actor: User, courseId: string, studentUserId: string) {
  const course = staffCourse(repo, actor, courseId);
  const rows = repo.state().bonusRecords
    .filter((item) => item.courseId === course.id && item.studentUserId === studentUserId)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(b.id))
    .map((item) => ({
      ...item,
      assessmentTitle: item.assessmentId ? repo.findAssessment(item.assessmentId)?.title ?? null : null,
      recordedByName: repo.findUser(item.recordedBy)?.displayName ?? "未知",
      revokedByName: item.revokedBy ? repo.findUser(item.revokedBy)?.displayName ?? null : null,
      pending: pendingForStudent(repo, item.studentUserId, item.assessmentId),
    }));
  return rows;
}
