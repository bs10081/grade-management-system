import type {
  AuditEvent,
  AttendanceRecord,
  BonusRecord,
  CourseCategoryWeight,
  CourseTemplate,
  DatabaseState,
  DiscrepancyReport,
  Grade,
  GradeChangeRequest,
  IdempotencyRecord,
  InteractionRecord,
  Paper,
  ScanEvent,
} from "@/lib/domain/types";
import { errors } from "@/lib/domain/errors";
import { createMemoryRepository } from "./memory";
import type { Repository } from "./repository";
import type { SqlClient } from "./sql-types";
import { affectedRows } from "./sql-types";
import { protectToken, type TokenProtectionKeys, unprotectToken } from "./token-protection";

type Row = Record<string, unknown>;

function text(value: unknown): string {
  return String(value);
}

function number(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function optionalText(value: unknown): string | undefined {
  return value == null ? undefined : String(value);
}

function optionalNumber(value: unknown): number | undefined {
  return value == null ? undefined : number(value);
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const raw = String(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : new Date(raw).toISOString().slice(0, 10);
}

function json(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}

export async function loadDatabaseState(client: SqlClient, keys: TokenProtectionKeys): Promise<DatabaseState> {
  const usersResult = await client.query<Row>(
    "SELECT id, display_name, default_role, student_id FROM app_users ORDER BY id",
  );
  const coursesResult = await client.query<Row>(
    `SELECT c.id, c.name, c.term, c.timezone, c.grade_lock_on_save,
       c.grade_change_approval_threshold, c.is_locked, c.locked_at, c.locked_by,
       c.policy_version,
       COALESCE(array_agg(cm.user_id ORDER BY cm.user_id) FILTER (WHERE cm.user_id IS NOT NULL), '{}') AS member_ids
     FROM courses c LEFT JOIN course_memberships cm ON cm.course_id = c.id
     GROUP BY c.id, c.name, c.term, c.timezone, c.grade_lock_on_save,
       c.grade_change_approval_threshold, c.is_locked, c.locked_at, c.locked_by,
       c.policy_version ORDER BY c.id`,
  );
  const assessmentsResult = await client.query<Row>(
    `SELECT id, course_id, code, title, category, max_score, paper_max_score, weight, risk_threshold, created_from_template_id,
       lesson_date, makeup_for_assessment_id, score_policy, assessment_date, results_state,
       results_published_at, results_published_by, publication_version
     FROM assessments ORDER BY id`,
  );
  const papersResult = await client.query<Row>(
    `SELECT id, student_user_id, course_id, assessment_id, token_ciphertext, token_iv,
       token_auth_tag, version, status, superseded_by_paper_id, status_reason,
       status_changed_at, status_changed_by
     FROM paper_instances ORDER BY id`,
  );
  const gradesResult = await client.query<Row>(
    `SELECT id, student_user_id, assessment_id, score, status, version, updated_at,
       updated_by, locked, locked_at
     FROM grades ORDER BY id`,
  );
  const templatesResult = await client.query<Row>(
    `SELECT id, course_id, name, description, assessment_title, category, max_score, paper_max_score,
       weight, risk_threshold, lesson_date, version, created_by
     FROM course_templates ORDER BY id`,
  );
  const auditResult = await client.query<Row>(
    `SELECT id, course_id, actor_id, actor_name, action, target_type, target_id,
       old_value, new_value, note, created_at
     FROM audit_events ORDER BY created_at, id`,
  );
  const scansResult = await client.query<Row>(
    `SELECT id, course_id, actor_id, paper_id, action, created_at
     FROM scan_events ORDER BY created_at, id`,
  );
  const discrepanciesResult = await client.query<Row>(
    `SELECT id, course_id, paper_id, student_user_id, assessment_id, grade_version,
       physical_score, system_score, note, status, created_at, resolved_at, resolved_by, resolution_note
     FROM discrepancy_reports ORDER BY created_at, id`,
  );
  const idempotencyResult = await client.query<Row>(
    `SELECT scope, key, fingerprint, response FROM idempotency_records ORDER BY scope, key`,
  );
  const gradeChangeRequestsResult = await client.query<Row>(
    `SELECT id, grade_id, course_id, requested_by, old_score, old_status, new_score,
       new_status, reason, request_type, status, grade_version, reviewed_by,
       reviewed_at, review_note, created_at
     FROM grade_change_requests ORDER BY created_at, id`,
  );
  const attendanceResult = await client.query<Row>(
    `SELECT id, course_id, student_user_id, attendance_date, record_type, note,
       recorded_by, created_at, status, superseded_by, change_reason, changed_at, changed_by
     FROM attendance_records ORDER BY created_at, id`,
  );
  const bonusResult = await client.query<Row>(
    `SELECT id, course_id, student_user_id, bonus_date, target, assessment_id,
       points_paper, points_system, paper_max_score, system_max_score, reason, status,
       recorded_by, created_at, revoked_by, revoked_at, revoke_reason, version
     FROM bonus_records ORDER BY created_at, id`,
  );
  const interactionResult = await client.query<Row>(
    `SELECT id, course_id, student_user_id, interaction_date, score, note,
       recorded_by, created_at FROM interaction_records ORDER BY created_at, id`,
  );
  const categoryWeightsResult = await client.query<Row>(
    `SELECT id, course_id, category, weight, version, updated_by, updated_at
     FROM course_category_weights ORDER BY course_id, category`,
  );
  const exportSnapshotsResult = await client.query<Row>(
    `SELECT id, course_id, created_by, format, checksum, row_count, parameters, created_at
     FROM export_snapshots ORDER BY created_at, id`,
  );
  const groupsResult = await client.query<Row>(
    `SELECT id, course_id, name, description, created_at FROM student_groups ORDER BY course_id, name, id`,
  );
  const groupMembersResult = await client.query<Row>(
    `SELECT id, group_id, student_user_id, is_adjusted, joined_at
     FROM student_group_members ORDER BY group_id, student_user_id, id`,
  );

  return {
    users: usersResult.rows.map((row) => ({
      id: text(row.id), displayName: text(row.display_name),
      role: text(row.default_role) as DatabaseState["users"][number]["role"],
      studentId: optionalText(row.student_id),
    })),
    courses: coursesResult.rows.map((row) => ({
      id: text(row.id), name: text(row.name), term: text(row.term), timezone: text(row.timezone),
      memberIds: Array.isArray(row.member_ids) ? row.member_ids.map(text) : [],
      gradeLockOnSave: Boolean(row.grade_lock_on_save),
      gradeChangeApprovalThreshold: row.grade_change_approval_threshold == null
        ? null : number(row.grade_change_approval_threshold),
      isLocked: Boolean(row.is_locked),
      lockedAt: row.locked_at == null ? undefined : iso(row.locked_at),
      lockedBy: optionalText(row.locked_by),
      policyVersion: number(row.policy_version),
    })),
    assessments: assessmentsResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), code: optionalText(row.code), title: text(row.title),
      category: text(row.category), maxScore: number(row.max_score), weight: number(row.weight),
      paperMaxScore: optionalNumber(row.paper_max_score),
      riskThreshold: number(row.risk_threshold),
      createdFromTemplateId: optionalText(row.created_from_template_id),
      lessonDate: row.lesson_date == null ? undefined : dateOnly(row.lesson_date),
      makeupForAssessmentId: optionalText(row.makeup_for_assessment_id),
      scorePolicy: optionalText(row.score_policy) as DatabaseState["assessments"][number]["scorePolicy"],
      assessmentDate: row.assessment_date == null ? undefined : dateOnly(row.assessment_date),
      resultsState: text(row.results_state) as DatabaseState["assessments"][number]["resultsState"],
      resultsPublishedAt: row.results_published_at == null ? undefined : iso(row.results_published_at),
      resultsPublishedBy: optionalText(row.results_published_by),
      publicationVersion: number(row.publication_version),
    })),
    papers: papersResult.rows.map((row) => ({
      id: text(row.id),
      token: unprotectToken({
        ciphertext: text(row.token_ciphertext), iv: text(row.token_iv), authTag: text(row.token_auth_tag),
      }, keys),
      studentUserId: text(row.student_user_id), courseId: text(row.course_id),
      assessmentId: text(row.assessment_id), version: number(row.version),
      status: text(row.status) as Paper["status"],
      supersededByPaperId: optionalText(row.superseded_by_paper_id),
      statusReason: optionalText(row.status_reason),
      statusChangedAt: row.status_changed_at == null ? undefined : iso(row.status_changed_at),
      statusChangedBy: optionalText(row.status_changed_by),
    })),
    grades: gradesResult.rows.map((row) => ({
      id: text(row.id), studentUserId: text(row.student_user_id), assessmentId: text(row.assessment_id),
      score: row.score == null ? null : number(row.score), status: text(row.status) as Grade["status"],
      version: number(row.version), updatedAt: iso(row.updated_at), updatedBy: text(row.updated_by),
      locked: Boolean(row.locked), lockedAt: row.locked_at == null ? undefined : iso(row.locked_at),
    })),
    templates: templatesResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), name: text(row.name),
      description: text(row.description), assessmentTitle: text(row.assessment_title),
      category: text(row.category), maxScore: number(row.max_score), weight: number(row.weight),
      paperMaxScore: optionalNumber(row.paper_max_score),
      riskThreshold: number(row.risk_threshold), version: number(row.version), createdBy: text(row.created_by),
      lessonDate: row.lesson_date == null ? undefined : dateOnly(row.lesson_date),
    })),
    auditEvents: auditResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), actorId: text(row.actor_id),
      actorName: text(row.actor_name), action: text(row.action),
      targetType: text(row.target_type) as AuditEvent["targetType"], targetId: text(row.target_id),
      oldValue: json(row.old_value), newValue: json(row.new_value), note: text(row.note),
      createdAt: iso(row.created_at),
    })),
    scanEvents: scansResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), actorId: text(row.actor_id),
      paperId: text(row.paper_id), action: text(row.action) as ScanEvent["action"], createdAt: iso(row.created_at),
    })),
    discrepancyReports: discrepanciesResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), paperId: text(row.paper_id),
      studentUserId: text(row.student_user_id), assessmentId: text(row.assessment_id),
      gradeVersion: number(row.grade_version), physicalScore: number(row.physical_score),
      systemScore: number(row.system_score), note: text(row.note),
      status: text(row.status) as DiscrepancyReport["status"], createdAt: iso(row.created_at),
      resolvedAt: row.resolved_at == null ? undefined : iso(row.resolved_at),
      resolvedBy: optionalText(row.resolved_by), resolutionNote: optionalText(row.resolution_note),
    })),
    gradeChangeRequests: gradeChangeRequestsResult.rows.map((row) => ({
      id: text(row.id), gradeId: text(row.grade_id), courseId: text(row.course_id),
      requestedBy: text(row.requested_by), oldScore: row.old_score == null ? null : number(row.old_score),
      oldStatus: text(row.old_status) as Grade["status"],
      newScore: row.new_score == null ? null : number(row.new_score),
      newStatus: text(row.new_status) as Grade["status"], reason: text(row.reason),
      requestType: text(row.request_type) as GradeChangeRequest["requestType"],
      status: text(row.status) as GradeChangeRequest["status"], gradeVersion: number(row.grade_version),
      reviewedBy: optionalText(row.reviewed_by),
      reviewedAt: row.reviewed_at == null ? undefined : iso(row.reviewed_at),
      reviewNote: optionalText(row.review_note), createdAt: iso(row.created_at),
    })),
    attendanceRecords: attendanceResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), studentUserId: text(row.student_user_id),
      date: dateOnly(row.attendance_date), recordType: text(row.record_type) as AttendanceRecord["recordType"],
      note: text(row.note), recordedBy: text(row.recorded_by), createdAt: iso(row.created_at),
      status: text(row.status) as AttendanceRecord["status"],
      supersededBy: optionalText(row.superseded_by),
      changeReason: optionalText(row.change_reason),
      changedAt: row.changed_at == null ? undefined : iso(row.changed_at),
      changedBy: optionalText(row.changed_by),
    })),
    bonusRecords: bonusResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), studentUserId: text(row.student_user_id),
      date: dateOnly(row.bonus_date),
      target: text(row.target) as BonusRecord["target"],
      assessmentId: optionalText(row.assessment_id),
      pointsPaper: number(row.points_paper), pointsSystem: number(row.points_system),
      paperMaxScore: optionalNumber(row.paper_max_score),
      systemMaxScore: optionalNumber(row.system_max_score),
      reason: text(row.reason),
      status: text(row.status) as BonusRecord["status"],
      recordedBy: text(row.recorded_by), createdAt: iso(row.created_at),
      revokedBy: optionalText(row.revoked_by),
      revokedAt: row.revoked_at == null ? undefined : iso(row.revoked_at),
      revokeReason: optionalText(row.revoke_reason),
      version: number(row.version),
    })),
    interactionRecords: interactionResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), studentUserId: text(row.student_user_id),
      date: dateOnly(row.interaction_date), score: number(row.score), note: text(row.note),
      recordedBy: text(row.recorded_by), createdAt: iso(row.created_at),
    })),
    categoryWeights: categoryWeightsResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id),
      category: text(row.category) as CourseCategoryWeight["category"],
      weight: number(row.weight), version: number(row.version),
      updatedBy: text(row.updated_by), updatedAt: iso(row.updated_at),
    })),
    exportSnapshots: exportSnapshotsResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), createdBy: text(row.created_by),
      format: text(row.format) as "csv", checksum: text(row.checksum),
      rowCount: number(row.row_count), parameters: json(row.parameters) as Record<string, unknown>,
      createdAt: iso(row.created_at),
    })),
    groups: groupsResult.rows.map((row) => ({
      id: text(row.id), courseId: text(row.course_id), name: text(row.name),
      description: text(row.description), createdAt: iso(row.created_at),
    })),
    groupMembers: groupMembersResult.rows.map((row) => ({
      id: text(row.id), groupId: text(row.group_id), studentUserId: text(row.student_user_id),
      isAdjusted: Boolean(row.is_adjusted), joinedAt: iso(row.joined_at),
    })),
    idempotency: idempotencyResult.rows.map((row) => ({
      scope: text(row.scope), key: text(row.key), fingerprint: text(row.fingerprint), response: json(row.response),
    })),
  };
}

function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

function changed(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) !== JSON.stringify(right);
}

async function insertTemplate(client: SqlClient, item: CourseTemplate) {
  await client.query(
    `INSERT INTO course_templates
      (id, course_id, name, description, assessment_title, category, max_score, paper_max_score, weight,
       risk_threshold, lesson_date, version, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [item.id, item.courseId, item.name, item.description, item.assessmentTitle, item.category,
      item.maxScore, item.paperMaxScore ?? null, item.weight, item.riskThreshold, item.lessonDate ?? null, item.version, item.createdBy],
  );
}

async function insertPaper(client: SqlClient, item: Paper, keys: TokenProtectionKeys) {
  const token = protectToken(item.token, keys);
  await client.query(
    `INSERT INTO paper_instances
      (id, student_user_id, course_id, assessment_id, token_lookup_hash, token_ciphertext,
       token_iv, token_auth_tag, token_hint, version, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [item.id, item.studentUserId, item.courseId, item.assessmentId, token.lookupHash,
      token.ciphertext, token.iv, token.authTag, token.hint, item.version, item.status],
  );
}

async function insertAudit(client: SqlClient, item: AuditEvent) {
  await client.query(
    `INSERT INTO audit_events
      (id, course_id, actor_id, actor_name, action, target_type, target_id, old_value,
       new_value, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11)`,
    [item.id, item.courseId, item.actorId, item.actorName, item.action, item.targetType,
      item.targetId, JSON.stringify(item.oldValue), JSON.stringify(item.newValue), item.note, item.createdAt],
  );
}

async function insertScan(client: SqlClient, item: ScanEvent) {
  await client.query(
    `INSERT INTO scan_events (id, course_id, actor_id, paper_id, action, created_at)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [item.id, item.courseId, item.actorId, item.paperId, item.action, item.createdAt],
  );
}

async function insertIdempotency(client: SqlClient, item: IdempotencyRecord) {
  await client.query(
    `INSERT INTO idempotency_records (scope, key, fingerprint, response)
     VALUES ($1,$2,$3,$4::jsonb)`,
    [item.scope, item.key, item.fingerprint, JSON.stringify(item.response)],
  );
}

async function insertCategoryWeight(client: SqlClient, item: CourseCategoryWeight) {
  await client.query(
    `INSERT INTO course_category_weights
      (id, course_id, category, weight, version, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [item.id, item.courseId, item.category, item.weight, item.version, item.updatedBy, item.updatedAt],
  );
}

async function insertInteraction(client: SqlClient, item: InteractionRecord) {
  await client.query(
    `INSERT INTO interaction_records
      (id, course_id, student_user_id, interaction_date, score, note, recorded_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [item.id, item.courseId, item.studentUserId, item.date, item.score, item.note,
      item.recordedBy, item.createdAt],
  );
}

async function insertAttendance(client: SqlClient, item: AttendanceRecord) {
  await client.query(
    `INSERT INTO attendance_records
      (id, course_id, student_user_id, attendance_date, record_type, note, recorded_by, created_at,
       status, superseded_by, change_reason, changed_at, changed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [item.id, item.courseId, item.studentUserId, item.date, item.recordType,
      item.note, item.recordedBy, item.createdAt,
      item.status ?? "active", item.supersededBy ?? null, item.changeReason ?? null,
      item.changedAt ?? null, item.changedBy ?? null],
  );
}

async function insertBonus(client: SqlClient, item: BonusRecord) {
  await client.query(
    `INSERT INTO bonus_records
      (id, course_id, student_user_id, bonus_date, target, assessment_id, points_paper,
       points_system, paper_max_score, system_max_score, reason, status, recorded_by,
       created_at, revoked_by, revoked_at, revoke_reason, version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [item.id, item.courseId, item.studentUserId, item.date, item.target, item.assessmentId ?? null,
      item.pointsPaper, item.pointsSystem, item.paperMaxScore ?? null, item.systemMaxScore ?? null,
      item.reason, item.status, item.recordedBy, item.createdAt,
      item.revokedBy ?? null, item.revokedAt ?? null, item.revokeReason ?? null, item.version],
  );
}

async function insertExportSnapshot(client: SqlClient, item: DatabaseState["exportSnapshots"][number]) {
  await client.query(
    `INSERT INTO export_snapshots
      (id, course_id, created_by, format, checksum, row_count, parameters, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [item.id, item.courseId, item.createdBy, item.format, item.checksum, item.rowCount,
      JSON.stringify(item.parameters), item.createdAt],
  );
}

async function insertGroup(client: SqlClient, item: DatabaseState["groups"][number]) {
  await client.query(
    `INSERT INTO student_groups (id, course_id, name, description, created_at)
     VALUES ($1,$2,$3,$4,$5)`,
    [item.id, item.courseId, item.name, item.description, item.createdAt],
  );
}

async function insertGroupMember(client: SqlClient, item: DatabaseState["groupMembers"][number]) {
  await client.query(
    `INSERT INTO student_group_members (id, group_id, student_user_id, is_adjusted, joined_at)
     VALUES ($1,$2,$3,$4,$5)`,
    [item.id, item.groupId, item.studentUserId, item.isAdjusted, item.joinedAt],
  );
}

export async function flushDatabaseState(
  client: SqlClient,
  original: DatabaseState,
  current: DatabaseState,
  keys: TokenProtectionKeys,
): Promise<void> {
  const originalCourses = byId(original.courses);
  for (const item of current.courses) {
    const before = originalCourses.get(item.id);
    if (before && changed(before, item)) {
      const result = await client.query(
        `UPDATE courses SET grade_lock_on_save = $1, grade_change_approval_threshold = $2,
           is_locked = $3, locked_at = $4, locked_by = $5, policy_version = $6
         WHERE id = $7 AND policy_version = $8`,
        [item.gradeLockOnSave, item.gradeChangeApprovalThreshold, item.isLocked,
          item.lockedAt ?? null, item.lockedBy ?? null, item.policyVersion, item.id, before.policyVersion],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "course_policy", current_version: before.policyVersion });
      }
    }
  }

  const originalCategoryWeights = byId(original.categoryWeights);
  for (const item of current.categoryWeights) {
    const before = originalCategoryWeights.get(item.id);
    if (!before) {
      await insertCategoryWeight(client, item);
    } else if (changed(before, item)) {
      const result = await client.query(
        `UPDATE course_category_weights
         SET weight = $1, version = $2, updated_by = $3, updated_at = $4
         WHERE id = $5 AND version = $6`,
        [item.weight, item.version, item.updatedBy, item.updatedAt, item.id, before.version],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "category_weight", current_version: before.version });
      }
    }
  }

  const originalTemplates = byId(original.templates);
  for (const item of current.templates) {
    if (!originalTemplates.has(item.id)) await insertTemplate(client, item);
  }

  const originalAssessments = byId(original.assessments);
  for (const item of current.assessments) {
    const before = originalAssessments.get(item.id);
    if (!before) {
      await client.query(
        `INSERT INTO assessments
          (id, course_id, code, title, category, max_score, paper_max_score, weight, risk_threshold, created_from_template_id,
           lesson_date, makeup_for_assessment_id, score_policy, assessment_date, results_state,
           results_published_at, results_published_by, publication_version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [item.id, item.courseId, item.code ?? null, item.title, item.category, item.maxScore,
          item.paperMaxScore ?? null, item.weight,
          item.riskThreshold, item.createdFromTemplateId ?? null, item.lessonDate ?? null,
          item.makeupForAssessmentId ?? null, item.scorePolicy ?? null, item.assessmentDate ?? null,
          item.resultsState, item.resultsPublishedAt ?? null, item.resultsPublishedBy ?? null,
          item.publicationVersion],
      );
    } else if (changed(before, item)) {
      const result = await client.query(
        `UPDATE assessments SET results_state = $1, results_published_at = $2,
           results_published_by = $3, publication_version = $4
         WHERE id = $5 AND publication_version = $6`,
        [item.resultsState, item.resultsPublishedAt ?? null, item.resultsPublishedBy ?? null,
          item.publicationVersion, item.id, before.publicationVersion],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "assessment_publication", current_version: before.publicationVersion });
      }
    }
  }

  const originalPapers = byId(original.papers);
  for (const item of current.papers) {
    if (!originalPapers.has(item.id)) await insertPaper(client, item, keys);
  }
  for (const item of current.papers) {
    const before = originalPapers.get(item.id);
    if (before && changed(before, item)) {
      const result = await client.query(
        `UPDATE paper_instances SET version = $1, status = $2, superseded_by_paper_id = $3,
           status_reason = $4, status_changed_at = $5, status_changed_by = $6
         WHERE id = $7 AND version = $8 AND status = $9`,
        [item.version, item.status, item.supersededByPaperId ?? null, item.statusReason ?? null,
          item.statusChangedAt ?? null, item.statusChangedBy ?? null, item.id, before.version, before.status],
      );
      if (affectedRows(result) !== 1) throw errors.versionConflict({ entity: "paper", current_version: before.version });
    }
  }

  const originalGrades = byId(original.grades);
  for (const item of current.grades) {
    const before = originalGrades.get(item.id);
    if (!before) {
      await client.query(
        `INSERT INTO grades
          (id, student_user_id, assessment_id, score, status, version, updated_at, updated_by,
           locked, locked_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [item.id, item.studentUserId, item.assessmentId, item.score, item.status,
          item.version, item.updatedAt, item.updatedBy, item.locked, item.lockedAt ?? null],
      );
    } else if (changed(before, item)) {
      const result = await client.query(
        `UPDATE grades SET score = $1, status = $2, version = $3, updated_at = $4,
           updated_by = $5, locked = $6, locked_at = $7
         WHERE id = $8 AND version = $9`,
        [item.score, item.status, item.version, item.updatedAt, item.updatedBy,
          item.locked, item.lockedAt ?? null, item.id, before.version],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "grade", current_version: before.version });
      }
    }
  }

  const originalAudits = byId(original.auditEvents);
  for (const item of current.auditEvents) if (!originalAudits.has(item.id)) await insertAudit(client, item);
  const originalScans = byId(original.scanEvents);
  for (const item of current.scanEvents) if (!originalScans.has(item.id)) await insertScan(client, item);
  const originalDiscrepancies = byId(original.discrepancyReports);
  for (const item of current.discrepancyReports) {
    const before = originalDiscrepancies.get(item.id);
    if (!before) {
      await client.query(
        `INSERT INTO discrepancy_reports
          (id, course_id, paper_id, student_user_id, assessment_id, grade_version,
           physical_score, system_score, note, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [item.id, item.courseId, item.paperId, item.studentUserId, item.assessmentId,
          item.gradeVersion, item.physicalScore, item.systemScore, item.note, item.status, item.createdAt],
      );
    } else if (changed(before, item)) {
      const result = await client.query(
        `UPDATE discrepancy_reports SET status = $1, resolved_at = $2, resolved_by = $3, resolution_note = $4
         WHERE id = $5 AND status = $6`,
        [item.status, item.resolvedAt ?? null, item.resolvedBy ?? null,
          item.resolutionNote ?? null, item.id, before.status],
      );
      if (affectedRows(result) !== 1) throw errors.versionConflict({ entity: "discrepancy", current_status: before.status });
    }
  }
  const originalGradeChangeRequests = byId(original.gradeChangeRequests);
  for (const item of current.gradeChangeRequests) {
    const before = originalGradeChangeRequests.get(item.id);
    if (!before) {
      await client.query(
        `INSERT INTO grade_change_requests
          (id, grade_id, course_id, requested_by, old_score, old_status, new_score,
           new_status, reason, request_type, status, grade_version, reviewed_by,
           reviewed_at, review_note, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [item.id, item.gradeId, item.courseId, item.requestedBy, item.oldScore, item.oldStatus,
          item.newScore, item.newStatus, item.reason, item.requestType, item.status,
          item.gradeVersion, item.reviewedBy ?? null, item.reviewedAt ?? null,
          item.reviewNote ?? null, item.createdAt],
      );
    } else if (changed(before, item)) {
      const result = await client.query(
        `UPDATE grade_change_requests SET status = $1, reviewed_by = $2,
           reviewed_at = $3, review_note = $4
         WHERE id = $5 AND status = $6`,
        [item.status, item.reviewedBy ?? null, item.reviewedAt ?? null,
          item.reviewNote ?? null, item.id, before.status],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "grade_change_request", current_status: before.status });
      }
    }
  }
  const originalAttendance = byId(original.attendanceRecords);
  for (const item of current.attendanceRecords) {
    const before = originalAttendance.get(item.id);
    if (!before) {
      await insertAttendance(client, item);
      continue;
    }
    if (changed(before, item)) {
      // 出缺勤更正／撤銷：舊事件保留，只推進狀態欄位，並以原狀態做樂觀鎖。
      const result = await client.query(
        `UPDATE attendance_records SET status = $1, superseded_by = $2, change_reason = $3,
           changed_at = $4, changed_by = $5
         WHERE id = $6 AND status IS NOT DISTINCT FROM $7`,
        [item.status ?? "active", item.supersededBy ?? null, item.changeReason ?? null,
          item.changedAt ?? null, item.changedBy ?? null, item.id, before.status ?? "active"],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "attendance", current_status: before.status ?? "active" });
      }
    }
  }
  const originalInteractions = byId(original.interactionRecords);
  for (const item of current.interactionRecords) {
    if (!originalInteractions.has(item.id)) await insertInteraction(client, item);
  }
  const originalBonuses = byId(original.bonusRecords);
  for (const item of current.bonusRecords) {
    const before = originalBonuses.get(item.id);
    if (!before) {
      await insertBonus(client, item);
    } else if (changed(before, item)) {
      // 加分只允許撤銷（status/revoke_*），點數與尺度快照不可改。
      const result = await client.query(
        `UPDATE bonus_records SET status = $1, version = $2, revoked_by = $3,
           revoked_at = $4, revoke_reason = $5
         WHERE id = $6 AND version = $7`,
        [item.status, item.version, item.revokedBy ?? null, item.revokedAt ?? null,
          item.revokeReason ?? null, item.id, before.version],
      );
      if (affectedRows(result) !== 1) {
        throw errors.versionConflict({ entity: "bonus", current_version: before.version });
      }
    }
  }
  const originalExportSnapshots = byId(original.exportSnapshots);
  for (const item of current.exportSnapshots) {
    if (!originalExportSnapshots.has(item.id)) await insertExportSnapshot(client, item);
  }
  const originalGroups = byId(original.groups);
  for (const item of current.groups) {
    if (!originalGroups.has(item.id)) await insertGroup(client, item);
  }
  const originalGroupMembers = byId(original.groupMembers);
  for (const item of current.groupMembers) {
    if (!originalGroupMembers.has(item.id)) await insertGroupMember(client, item);
  }
  const originalIdempotency = new Set(original.idempotency.map((item) => `${item.scope}\0${item.key}`));
  for (const item of current.idempotency) {
    if (!originalIdempotency.has(`${item.scope}\0${item.key}`)) await insertIdempotency(client, item);
  }
}

export async function seedDatabase(
  client: SqlClient,
  state: DatabaseState,
  keys: TokenProtectionKeys,
): Promise<void> {
  for (const user of state.users) {
    await client.query(
      `INSERT INTO app_users (id, display_name, default_role, student_id)
       VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
      [user.id, user.displayName, user.role, user.studentId ?? null],
    );
  }
  for (const course of state.courses) {
    await client.query(
      `INSERT INTO courses
        (id, name, term, timezone, grade_lock_on_save, grade_change_approval_threshold,
         is_locked, locked_at, locked_by, policy_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
      [course.id, course.name, course.term, course.timezone, course.gradeLockOnSave,
        course.gradeChangeApprovalThreshold, course.isLocked, course.lockedAt ?? null,
        course.lockedBy ?? null, course.policyVersion],
    );
    for (const userId of course.memberIds) {
      const role = state.users.find((user) => user.id === userId)?.role;
      if (!role) continue;
      await client.query(
        `INSERT INTO course_memberships (course_id, user_id, role)
         VALUES ($1,$2,$3) ON CONFLICT (course_id, user_id) DO NOTHING`,
        [course.id, userId, role],
      );
    }
  }
  for (const item of state.categoryWeights) {
    const existing = await client.query<Row>(
      "SELECT id FROM course_category_weights WHERE course_id = $1 AND category = $2",
      [item.courseId, item.category],
    );
    if (existing.rows.length === 0) await insertCategoryWeight(client, item);
  }
  for (const template of state.templates) {
    const existing = await client.query<Row>("SELECT id FROM course_templates WHERE id = $1", [template.id]);
    if (existing.rows.length === 0) await insertTemplate(client, template);
  }
  for (const assessment of state.assessments) {
    await client.query(
      `INSERT INTO assessments
        (id, course_id, code, title, category, max_score, paper_max_score, weight, risk_threshold, created_from_template_id,
         lesson_date, makeup_for_assessment_id, score_policy, assessment_date, results_state,
         results_published_at, results_published_by, publication_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO NOTHING`,
      [assessment.id, assessment.courseId, assessment.code ?? null, assessment.title, assessment.category,
        assessment.maxScore, assessment.paperMaxScore ?? null, assessment.weight, assessment.riskThreshold,
        assessment.createdFromTemplateId ?? null, assessment.lessonDate ?? null,
        assessment.makeupForAssessmentId ?? null, assessment.scorePolicy ?? null,
        assessment.assessmentDate ?? null, assessment.resultsState,
        assessment.resultsPublishedAt ?? null, assessment.resultsPublishedBy ?? null,
        assessment.publicationVersion],
    );
  }
  for (const paper of state.papers) {
    const existing = await client.query<Row>("SELECT id FROM paper_instances WHERE id = $1", [paper.id]);
    if (existing.rows.length === 0) await insertPaper(client, paper, keys);
  }
  for (const grade of state.grades) {
    await client.query(
      `INSERT INTO grades
        (id, student_user_id, assessment_id, score, status, version, updated_at, updated_by,
         locked, locked_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
      [grade.id, grade.studentUserId, grade.assessmentId, grade.score, grade.status,
        grade.version, grade.updatedAt, grade.updatedBy, grade.locked, grade.lockedAt ?? null],
    );
  }
  for (const event of state.auditEvents) {
    const existing = await client.query<Row>("SELECT id FROM audit_events WHERE id = $1", [event.id]);
    if (existing.rows.length === 0) await insertAudit(client, event);
  }
  for (const event of state.scanEvents) {
    const existing = await client.query<Row>("SELECT id FROM scan_events WHERE id = $1", [event.id]);
    if (existing.rows.length === 0) await insertScan(client, event);
  }
  for (const item of state.discrepancyReports) {
    await client.query(
      `INSERT INTO discrepancy_reports
        (id, course_id, paper_id, student_user_id, assessment_id, grade_version,
         physical_score, system_score, note, status, created_at, resolved_at, resolved_by, resolution_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO NOTHING`,
      [item.id, item.courseId, item.paperId, item.studentUserId, item.assessmentId,
        item.gradeVersion, item.physicalScore, item.systemScore, item.note, item.status,
        item.createdAt, item.resolvedAt ?? null, item.resolvedBy ?? null, item.resolutionNote ?? null],
    );
  }
  for (const item of state.gradeChangeRequests) {
    await client.query(
      `INSERT INTO grade_change_requests
        (id, grade_id, course_id, requested_by, old_score, old_status, new_score,
         new_status, reason, request_type, status, grade_version, reviewed_by,
         reviewed_at, review_note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO NOTHING`,
      [item.id, item.gradeId, item.courseId, item.requestedBy, item.oldScore, item.oldStatus,
        item.newScore, item.newStatus, item.reason, item.requestType, item.status,
        item.gradeVersion, item.reviewedBy ?? null, item.reviewedAt ?? null,
        item.reviewNote ?? null, item.createdAt],
    );
  }
  for (const item of state.attendanceRecords) {
    await insertAttendance(client, item);
  }
  for (const item of state.interactionRecords) {
    const existing = await client.query<Row>("SELECT id FROM interaction_records WHERE id = $1", [item.id]);
    if (existing.rows.length === 0) await insertInteraction(client, item);
  }
  for (const item of state.bonusRecords) {
    await insertBonus(client, item);
  }
  for (const item of state.exportSnapshots) {
    const existing = await client.query<Row>("SELECT id FROM export_snapshots WHERE id = $1", [item.id]);
    if (existing.rows.length === 0) await insertExportSnapshot(client, item);
  }
  for (const item of state.groups) {
    const existing = await client.query<Row>("SELECT id FROM student_groups WHERE id = $1", [item.id]);
    if (existing.rows.length === 0) await insertGroup(client, item);
  }
  for (const item of state.groupMembers) {
    const existing = await client.query<Row>("SELECT id FROM student_group_members WHERE id = $1", [item.id]);
    if (existing.rows.length === 0) await insertGroupMember(client, item);
  }
  for (const item of state.idempotency) {
    await client.query(
      `INSERT INTO idempotency_records (scope, key, fingerprint, response)
       VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (scope, key) DO NOTHING`,
      [item.scope, item.key, item.fingerprint, JSON.stringify(item.response)],
    );
  }
}

export async function withSqlSnapshotRepository<T>(
  client: SqlClient,
  mode: "read" | "write",
  keys: TokenProtectionKeys,
  operation: (repository: Repository) => T | Promise<T>,
): Promise<T> {
  const original = await loadDatabaseState(client, keys);
  const working = structuredClone(original);
  const repository = createMemoryRepository(working);
  const result = await operation(repository);
  if (mode === "write") await flushDatabaseState(client, original, repository.state(), keys);
  return result;
}
