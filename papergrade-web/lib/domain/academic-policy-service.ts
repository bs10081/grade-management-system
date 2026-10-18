import { createHash, randomUUID } from "node:crypto";
import { requireStaff, requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import type { Assessment, AttendanceRecord, Grade, User } from "./types";
import { errors } from "./errors";
import { generateOpaqueToken } from "./token";

const EXAM_CATEGORIES = new Set(["midterm", "final", "workshop"]);

function staffCourse(repo: Repository, actor: User, courseId: string) {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}

function teacherCourse(repo: Repository, actor: User, courseId: string) {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}


export function isLeaveBypassed(
  repo: Repository,
  studentUserId: string,
  assessment: Assessment,
): boolean {
  if (!assessment.lessonDate || !["worksheet", "assignment"].includes(assessment.category)) return false;
  // 只有「有效」請假才免計：撤銷／被取代的 leave 事件不再免計（撤銷假單後重新採計）。
  return repo.state().attendanceRecords.some((item) =>
    item.courseId === assessment.courseId && item.studentUserId === studentUserId &&
    item.date === assessment.lessonDate && item.recordType === "leave" &&
    (item.status ?? "active") === "active");
}

function validGradeCandidate(repo: Repository, studentUserId: string, assessment: Assessment) {
  const grade = repo.findGrade(studentUserId, assessment.id);
  if (!grade || grade.status === "excused" || grade.status === "void" ||
      isLeaveBypassed(repo, studentUserId, assessment)) return undefined;
  return {
    grade,
    assessment,
    score: grade.score ?? 0,
    percent: ((grade.score ?? 0) / assessment.maxScore) * 100,
  };
}

export function resolveEffectiveGrade(repo: Repository, studentUserId: string, assessmentId: string) {
  const selected = repo.findAssessment(assessmentId);
  if (!selected) throw errors.notFound("評量");
  const primary = selected.makeupForAssessmentId
    ? repo.findAssessment(selected.makeupForAssessmentId)
    : selected;
  if (!primary) throw errors.notFound("主考評量");
  if (isLeaveBypassed(repo, studentUserId, primary)) {
    return { primary, effective: null, bypassed: true, source: "leave" as const };
  }

  let effective = validGradeCandidate(repo, studentUserId, primary);
  const makeups = repo.state().assessments
    .filter((item) => item.makeupForAssessmentId === primary.id)
    .slice().sort((a, b) => (a.assessmentDate ?? "").localeCompare(b.assessmentDate ?? "") || a.id.localeCompare(b.id));
  for (const makeup of makeups) {
    const candidate = validGradeCandidate(repo, studentUserId, makeup);
    if (!candidate) continue;
    if (!effective || makeup.scorePolicy === "replace" || makeup.scorePolicy === "latest" ||
        (makeup.scorePolicy === "max" && candidate.percent > effective.percent)) {
      effective = candidate;
    }
  }
  return {
    primary,
    effective: effective ? {
      grade: effective.grade,
      assessment: effective.assessment,
      score: effective.score,
      percent: Math.round(effective.percent * 100) / 100,
      source: effective.assessment.id === primary.id ? "primary" as const : "makeup" as const,
      policy: effective.assessment.scorePolicy ?? null,
    } : null,
    bypassed: false,
    source: effective?.assessment.id === primary.id ? "primary" as const : effective ? "makeup" as const : "missing" as const,
  };
}

export function recordAttendance(
  repo: Repository,
  actor: User,
  input: {
    courseId: string;
    studentUserId: string;
    date: string;
    recordType: AttendanceRecord["recordType"];
    note: string;
    idempotencyKey: string;
  },
) {
  const course = staffCourse(repo, actor, input.courseId);
  const student = repo.findUser(input.studentUserId);
  if (!student || student.role !== "student" || !course.memberIds.includes(student.id)) throw errors.notFound("學生");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || Number.isNaN(Date.parse(`${input.date}T00:00:00Z`))) {
    throw errors.validation("出席日期必須是有效的 YYYY-MM-DD。");
  }
  const scope = `${actor.id}:${course.id}:attendance`;
  const fingerprint = createHash("sha256").update(
    `${student.id}\0${input.date}\0${input.recordType}\0${input.note.trim()}`,
  ).digest("hex");
  const prior = repo.findIdempotency<{ attendanceId: string }>(scope, input.idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    return { record: repo.state().attendanceRecords.find((item) => item.id === prior.response.attendanceId)!, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });
  const duplicate = repo.state().attendanceRecords.find((item) =>
    item.courseId === course.id && item.studentUserId === student.id && item.date === input.date &&
    item.recordType === input.recordType);
  if (duplicate) return { record: duplicate, idempotentReplay: true };
  const now = new Date().toISOString();
  const record: AttendanceRecord = {
    id: randomUUID(), courseId: course.id, studentUserId: student.id, date: input.date,
    recordType: input.recordType, note: input.note.trim(), recordedBy: actor.id, createdAt: now,
  };
  repo.saveAttendance(record);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "attendance.recorded", targetType: "attendance", targetId: record.id,
    oldValue: null, newValue: { studentUserId: student.id, date: record.date, recordType: record.recordType },
    note: record.note, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response: { attendanceId: record.id } });
  return { record, idempotentReplay: false };
}

export function createMakeupAssessment(
  repo: Repository,
  actor: User,
  primaryAssessmentId: string,
  input: { title: string; assessmentDate: string; scorePolicy: "replace" | "max" | "latest"; idempotencyKey: string },
) {
  requireTeacher(actor);
  const primary = repo.findAssessment(primaryAssessmentId);
  if (!primary || primary.makeupForAssessmentId) throw errors.notFound("主考評量");
  const course = teacherCourse(repo, actor, primary.courseId);
  if (!EXAM_CATEGORIES.has(primary.category)) throw errors.validation("只有期中、期末或 Workshop 主考可以建立補考／重考。");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.assessmentDate)) throw errors.validation("補考日期格式錯誤。");
  const title = input.title.trim();
  if (title.length < 2) throw errors.validation("補考名稱至少需要 2 個字。");
  const scope = `${actor.id}:${primary.id}:create-makeup`;
  const fingerprint = createHash("sha256")
    .update(`${title}\0${input.assessmentDate}\0${input.scorePolicy}`).digest("hex");
  const prior = repo.findIdempotency<ReturnType<typeof makeupResult>>(scope, input.idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    return { ...prior.response, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id, policy_version: course.policyVersion });
  const assessment: Assessment = {
    id: randomUUID(), courseId: course.id, title, category: primary.category,
    maxScore: primary.maxScore, weight: 0, riskThreshold: primary.riskThreshold,
    makeupForAssessmentId: primary.id, scorePolicy: input.scorePolicy,
    assessmentDate: input.assessmentDate, resultsState: "draft", publicationVersion: 1,
  };
  repo.saveAssessment(assessment);
  const students = repo.state().users.filter((user) => user.role === "student" && course.memberIds.includes(user.id));
  for (const student of students) {
    repo.savePaper({
      id: randomUUID(), token: generateOpaqueToken(), studentUserId: student.id,
      courseId: course.id, assessmentId: assessment.id, version: 1, status: "active",
    });
  }
  const now = new Date().toISOString();
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "assessment.makeup_created", targetType: "assessment", targetId: assessment.id,
    oldValue: null, newValue: { assessment, paperCount: students.length },
    note: `主考：${primary.title}；採計：${input.scorePolicy}`, createdAt: now,
  });
  const response = makeupResult(assessment, students.length);
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response });
  return { ...response, idempotentReplay: false };
}

function makeupResult(assessment: Assessment, paperCount: number) {
  return { assessment, paperCount };
}

export function publicationPreview(repo: Repository, actor: User, assessmentId: string) {
  requireStaff(actor);
  const assessment = repo.findAssessment(assessmentId);
  if (!assessment) throw errors.notFound("評量");
  staffCourse(repo, actor, assessment.courseId);
  const grades = repo.state().grades.filter((item) => item.assessmentId === assessment.id)
    .slice().sort((a, b) => a.id.localeCompare(b.id));
  const checksum = createHash("sha256").update(JSON.stringify({
    assessmentId: assessment.id,
    publicationVersion: assessment.publicationVersion,
    grades: grades.map((grade) => ({ id: grade.id, score: grade.score, status: grade.status, version: grade.version })),
  })).digest("hex");
  return {
    assessment: assessmentView(repo, assessment),
    gradeCount: grades.length,
    studentCount: repo.findCourse(assessment.courseId)?.memberIds
      .filter((id) => repo.findUser(id)?.role === "student").length ?? 0,
    checksum,
  };
}

export function setAssessmentPublication(
  repo: Repository,
  actor: User,
  assessmentId: string,
  input: { publish: boolean; expectedVersion: number; previewChecksum: string; reason: string; idempotencyKey: string },
) {
  requireTeacher(actor);
  const assessment = repo.findAssessment(assessmentId);
  if (!assessment) throw errors.notFound("評量");
  const course = teacherCourse(repo, actor, assessment.courseId);
  const scope = `${actor.id}:${assessment.id}:publication`;
  const fingerprint = createHash("sha256").update(
    `${input.publish}\0${input.expectedVersion}\0${input.previewChecksum}\0${input.reason.trim()}`,
  ).digest("hex");
  const prior = repo.findIdempotency<{ assessment: ReturnType<typeof assessmentView> }>(scope, input.idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    return { ...prior.response, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id });
  if (assessment.publicationVersion !== input.expectedVersion) {
    throw errors.versionConflict({ entity: "assessment_publication", current_version: assessment.publicationVersion });
  }
  const preview = publicationPreview(repo, actor, assessment.id);
  if (preview.checksum !== input.previewChecksum) {
    throw errors.versionConflict({ entity: "publication_preview", current_checksum: preview.checksum });
  }
  if ((assessment.resultsState === "published") === input.publish) {
    throw errors.versionConflict({ entity: "assessment_publication", current_state: assessment.resultsState });
  }
  const reason = input.reason.trim();
  if (reason.length < 3) throw errors.validation("公布／撤回原因至少需要 3 個字。");
  const now = new Date().toISOString();
  const updated: Assessment = {
    ...assessment,
    resultsState: input.publish ? "published" : "draft",
    resultsPublishedAt: input.publish ? now : undefined,
    resultsPublishedBy: input.publish ? actor.id : undefined,
    publicationVersion: assessment.publicationVersion + 1,
  };
  repo.saveAssessment(updated);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: input.publish ? "assessment.results_published" : "assessment.results_withdrawn",
    targetType: "assessment", targetId: assessment.id,
    oldValue: { resultsState: assessment.resultsState, publicationVersion: assessment.publicationVersion },
    newValue: { resultsState: updated.resultsState, publicationVersion: updated.publicationVersion,
      gradeCount: preview.gradeCount, previewChecksum: preview.checksum },
    note: reason, createdAt: now,
  });
  const response = { assessment: assessmentView(repo, updated) };
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response });
  return { ...response, idempotentReplay: false };
}

export function listAcademicOperations(repo: Repository, actor: User, courseId: string) {
  const course = staffCourse(repo, actor, courseId);
  const assessments = repo.state().assessments.filter((item) => item.courseId === course.id)
    .map((item) => ({
      ...assessmentView(repo, item),
      preview: publicationPreview(repo, actor, item.id),
    }));
  const students = course.memberIds.map((id) => repo.findUser(id))
    .filter((user): user is User => user?.role === "student")
    .map((user) => ({ id: user.id, displayName: user.displayName, studentId: user.studentId }));
  return { course: { id: course.id, name: course.name, term: course.term, isLocked: course.isLocked }, assessments, students };
}

function assessmentView(repo: Repository, assessment: Assessment) {
  const primary = assessment.makeupForAssessmentId ? repo.findAssessment(assessment.makeupForAssessmentId) : undefined;
  return {
    id: assessment.id, title: assessment.title, category: assessment.category,
    maxScore: assessment.maxScore, weight: assessment.weight, riskThreshold: assessment.riskThreshold,
    lessonDate: assessment.lessonDate ?? null,
    makeupForAssessmentId: assessment.makeupForAssessmentId ?? null,
    primaryTitle: primary?.title ?? null,
    scorePolicy: assessment.scorePolicy ?? null,
    assessmentDate: assessment.assessmentDate ?? null,
    resultsState: assessment.resultsState,
    resultsPublishedAt: assessment.resultsPublishedAt ?? null,
    publicationVersion: assessment.publicationVersion,
  };
}
