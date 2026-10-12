import { createHash, randomUUID } from "node:crypto";
import { authorizePaperRead, requireStaff } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import { errors } from "./errors";
import { assertValidToken } from "./token";
import type { AttendanceRecord, User } from "./types";

/**
 * 掃描出缺勤：沿用學習單 QR，但 QR **只用於辨認學生**。
 *
 * 規則是硬性的：
 * - 先選「上課日期」與模式（缺席／遲到）；掃到誰登記誰。沒掃到的人
 *   不自動判定出席或缺席——本服務永遠只寫被明確掃描／選人對應的事件。
 * - 操作日期由使用者選，絕不被紙本評量的 lessonDate 覆寫。
 * - 跨課程、已作廢／被取代、檢查碼錯誤的 QR 一律拒絕。
 * - 同場同狀態重複掃描：不新增第二筆、回傳既有紀錄（idempotentReplay）。
 * - 既有**不同**狀態不可默默覆寫：必須 confirmCorrection + 原因，
 *   舊事件保留為 superseded，新事件成為唯一有效狀態。
 * - 撤銷保留歷史（revoked），該日回到「未判定」。
 * - 同日多筆 active（0007 舊資料允許 absent+leave 並存）是歧義：
 *   一律回 CONFLICT 清單要求管理者明確處理，不模糊處理。
 * - 老師與助教同權；課程鎖定後禁止變更；所有寫入進 audit。
 */

export type AttendanceMode = "absent" | "late";

export function isAttendanceActive(record: AttendanceRecord): boolean {
  return (record.status ?? "active") === "active";
}

export function activeAttendanceOn(
  repo: Repository,
  courseId: string,
  studentUserId: string,
  date: string,
): AttendanceRecord[] {
  return repo.state().attendanceRecords.filter((item) =>
    item.courseId === courseId && item.studentUserId === studentUserId &&
    item.date === date && isAttendanceActive(item));
}

function staffCourse(repo: Repository, actor: User, courseId: string) {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}

function validDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
}

function requireCourseStudent(repo: Repository, courseId: string, studentUserId: string) {
  const student = repo.findUser(studentUserId);
  if (!student || student.role !== "student") throw errors.notFound("學生");
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(student.id)) throw errors.notFound("學生");
  return student;
}

function idempotentReplay(
  repo: Repository,
  actor: User,
  scope: string,
  key: string,
  fingerprint: string,
): { record: AttendanceRecord; idempotentReplay: true } | undefined {
  const prior = repo.findIdempotency<{ attendanceId: string }>(scope, key);
  if (!prior) return undefined;
  if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
  const existing = repo.state().attendanceRecords.find((item) => item.id === prior.response.attendanceId);
  if (existing) return { record: existing, idempotentReplay: true };
  return undefined;
}

function saveNewAttendance(
  repo: Repository,
  actor: User,
  input: {
    course: ReturnType<Repository["findCourse"]> & {};
    studentUserId: string;
    date: string;
    recordType: AttendanceRecord["recordType"];
    note: string;
    reason: string;
    action: string;
    oldValue: unknown;
    scope: string;
    idempotencyKey: string;
    fingerprint: string;
  },
): { record: AttendanceRecord; idempotentReplay: false } {
  const now = new Date().toISOString();
  const record: AttendanceRecord = {
    id: randomUUID(), courseId: input.course.id, studentUserId: input.studentUserId,
    date: input.date, recordType: input.recordType, note: input.note,
    recordedBy: actor.id, createdAt: now, status: "active",
  };
  repo.saveAttendance(record);
  repo.appendAudit({
    id: randomUUID(), courseId: input.course.id, actorId: actor.id, actorName: actor.displayName,
    action: input.action, targetType: "attendance", targetId: record.id,
    oldValue: input.oldValue,
    newValue: { studentUserId: record.studentUserId, date: record.date, recordType: record.recordType },
    note: input.reason, createdAt: now,
  });
  repo.saveIdempotency({
    scope: input.scope, key: input.idempotencyKey, fingerprint: input.fingerprint,
    response: { attendanceId: record.id },
  });
  return { record, idempotentReplay: false };
}

/**
 * 出缺勤登記／更正的核心路徑（手動與掃描共用）。
 *
 * `confirmCorrection` 未給時，遇到不同狀態的既有有效紀錄一律 409，
 * details 帶既有紀錄讓 UI 顯示舊值並要求明確更正。
 */
export function recordAttendanceEvent(
  repo: Repository,
  actor: User,
  input: {
    courseId: string;
    studentUserId: string;
    date: string;
    recordType: AttendanceRecord["recordType"];
    note: string;
    reason: string;
    confirmCorrection?: boolean;
    idempotencyKey: string;
    scopeSuffix?: string;
  },
) {
  const course = staffCourse(repo, actor, input.courseId);
  const student = requireCourseStudent(repo, course.id, input.studentUserId);
  if (!validDate(input.date)) throw errors.validation("出席日期必須是有效的 YYYY-MM-DD。");
  const note = input.note.trim();
  const reason = input.reason.trim();
  if (input.confirmCorrection === true && reason.length < 3) {
    throw errors.validation("更正原因至少需要 3 個字。");
  }
  const scope = `${actor.id}:${course.id}:${input.scopeSuffix ?? "attendance"}`;
  const fingerprint = createHash("sha256").update(
    `${student.id}\0${input.date}\0${input.recordType}\0${note}\0${input.confirmCorrection === true}\0${reason}`,
  ).digest("hex");
  const replay = idempotentReplay(repo, actor, scope, input.idempotencyKey, fingerprint);
  if (replay) return replay;
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });

  const active = activeAttendanceOn(repo, course.id, student.id, input.date);
  if (active.length > 1) {
    // 舊資料允許同日多狀態：不模糊處理，列出衝突要求明確撤銷／更正。
    throw errors.versionConflict({
      entity: "attendance_conflict", date: input.date,
      records: active.map((item) => ({ id: item.id, recordType: item.recordType, note: item.note })),
    });
  }
  const existing = active[0];
  if (existing && existing.recordType === input.recordType) {
    // 同場同狀態重複掃描：不新增第二筆，也不重複進 audit。
    return { record: existing, idempotentReplay: true };
  }
  if (existing) {
    if (input.confirmCorrection !== true) {
      throw errors.versionConflict({
        entity: "attendance", current_record_id: existing.id,
        current_record_type: existing.recordType, current_note: existing.note,
        requires: "confirmCorrection+reason",
      });
    }
    const now = new Date().toISOString();
    const created = saveNewAttendance(repo, actor, {
      course, studentUserId: student.id, date: input.date, recordType: input.recordType,
      note, reason, action: "attendance.corrected",
      oldValue: { recordId: existing.id, recordType: existing.recordType, note: existing.note },
      scope, idempotencyKey: input.idempotencyKey, fingerprint,
    });
    repo.saveAttendance({
      ...existing, status: "superseded", supersededBy: created.record.id,
      changeReason: reason, changedAt: now, changedBy: actor.id,
    });
    return created;
  }
  return saveNewAttendance(repo, actor, {
    course, studentUserId: student.id, date: input.date, recordType: input.recordType,
    note, reason: reason || (input.recordType === "leave" ? "核准請假" : "出席事件登記"),
    action: "attendance.recorded", oldValue: null,
    scope, idempotencyKey: input.idempotencyKey, fingerprint,
  });
}

/**
 * 掃描出缺勤：token 只用於辨認學生；課程由使用者選定的場次決定。
 * 跨課程／失效 QR 拒絕；操作日期不被紙本評量日期覆寫。
 */
export function recordScanAttendance(
  repo: Repository,
  actor: User,
  input: {
    courseId: string;
    token: string;
    date: string;
    mode: AttendanceMode;
    note?: string;
    reason?: string;
    confirmCorrection?: boolean;
    idempotencyKey: string;
  },
) {
  const course = staffCourse(repo, actor, input.courseId);
  const token = assertValidToken(input.token);
  const paper = repo.findPaperByToken(token);
  if (!paper) throw errors.tokenNotFound();
  authorizePaperRead(repo, actor, paper);
  if (paper.status === "revoked") throw errors.tokenRevoked();
  if (paper.status === "superseded") {
    throw errors.validation("此紙本已被新版取代，請掃新版 QR 或改用手動選人。");
  }
  if (paper.courseId !== course.id) {
    // 跨課程 QR：拒絕，且不洩漏它屬於哪門課。
    throw errors.tokenNotFound();
  }
  const now = new Date().toISOString();
  repo.appendScan({
    id: randomUUID(), courseId: course.id, actorId: actor.id, paperId: paper.id,
    action: "resolved", createdAt: now,
  });
  const result = recordAttendanceEvent(repo, actor, {
    courseId: course.id,
    studentUserId: paper.studentUserId,
    date: input.date,
    recordType: input.mode,
    note: input.note ?? "",
    reason: input.reason ?? `掃描登記（${input.mode === "absent" ? "缺席" : "遲到"}模式）`,
    confirmCorrection: input.confirmCorrection,
    idempotencyKey: input.idempotencyKey,
    scopeSuffix: "attendance-scan",
  });
  return { ...result, student: repo.findUser(paper.studentUserId)!, paperId: paper.id };
}

/** 撤銷一筆出缺勤事件：保留歷史（revoked），該日回到未判定。 */
export function revokeAttendance(
  repo: Repository,
  actor: User,
  recordId: string,
  input: { reason: string; idempotencyKey: string },
) {
  const record = repo.state().attendanceRecords.find((item) => item.id === recordId);
  if (!record) throw errors.notFound("出席紀錄");
  const course = staffCourse(repo, actor, record.courseId);
  const reason = input.reason.trim();
  if (reason.length < 3) throw errors.validation("撤銷原因至少需要 3 個字。");
  const scope = `${actor.id}:${course.id}:attendance-revoke`;
  const fingerprint = createHash("sha256").update(`${record.id}\0${reason}`).digest("hex");
  const replay = idempotentReplay(repo, actor, scope, input.idempotencyKey, fingerprint);
  if (replay) return replay;
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });
  if (!isAttendanceActive(record)) {
    throw errors.versionConflict({ entity: "attendance", current_status: record.status ?? "active" });
  }
  const now = new Date().toISOString();
  const revoked: AttendanceRecord = {
    ...record, status: "revoked", changeReason: reason, changedAt: now, changedBy: actor.id,
  };
  repo.saveAttendance(revoked);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "attendance.revoked", targetType: "attendance", targetId: record.id,
    oldValue: { recordType: record.recordType, date: record.date, status: "active" },
    newValue: { recordType: record.recordType, date: record.date, status: "revoked" },
    note: reason, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response: { attendanceId: record.id } });
  return { record: revoked, idempotentReplay: false };
}

/** 該生出缺勤摘要（只數 active 事件；撤銷／被取代不計）。供 Dashboard 與名單用。 */
export function attendanceSummaryForStudent(repo: Repository, courseId: string, studentUserId: string) {
  const active = repo.state().attendanceRecords.filter((item) =>
    item.courseId === courseId && item.studentUserId === studentUserId && isAttendanceActive(item));
  const countOf = (type: AttendanceRecord["recordType"]) =>
    active.filter((item) => item.recordType === type).length;
  const dates = active.map((item) => item.date).sort();
  return {
    absent: countOf("absent"),
    late: countOf("late"),
    leave: countOf("leave"),
    events: active.length,
    lastDate: dates.at(-1) ?? null,
    ambiguousDates: [...new Set(active.map((item) => item.date))]
      .filter((date) => active.filter((item) => item.date === date).length > 1)
      .sort(),
  };
}

/** 該日上課名單：有效狀態 + 歧義清單 + 未判定人數（沒掃到的人不變）。 */
export function listAttendanceForDate(repo: Repository, actor: User, courseId: string, date: string) {
  const course = staffCourse(repo, actor, courseId);
  if (!validDate(date)) throw errors.validation("日期必須是有效的 YYYY-MM-DD。");
  const students = course.memberIds.map((id) => repo.findUser(id))
    .filter((user): user is User => user?.role === "student")
    .slice().sort((a, b) => (a.studentId ?? "").localeCompare(b.studentId ?? "") || a.id.localeCompare(b.id));
  const rows = students.map((student) => {
    const active = activeAttendanceOn(repo, course.id, student.id, date);
    return {
      student: { id: student.id, displayName: student.displayName, studentId: student.studentId },
      status: active.length === 0 ? null : active.length === 1 ? active[0].recordType : "conflict",
      record: active.length === 1 ? active[0] : null,
      conflicts: active.length > 1
        ? active.map((item) => ({ id: item.id, recordType: item.recordType, note: item.note }))
        : [],
    };
  });
  return {
    course: { id: course.id, name: course.name, term: course.term, isLocked: course.isLocked },
    date,
    marked: rows.filter((row) => row.status && row.status !== "conflict").length,
    conflicts: rows.filter((row) => row.status === "conflict").length,
    unjudged: rows.filter((row) => row.status === null).length,
    students: rows,
  };
}
