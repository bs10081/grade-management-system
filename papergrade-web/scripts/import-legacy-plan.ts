import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Pool, type PoolClient } from "pg";
import { calculateStudentCourseGrade } from "@/lib/domain/course-grade-service";
import { generateOpaqueToken } from "@/lib/domain/token";
import type { DatabaseState, Paper } from "@/lib/domain/types";
import { createMemoryRepository } from "@/lib/repository/memory";
import { loadDatabaseState, seedDatabase } from "@/lib/repository/postgres-snapshot";
import type { SqlClient } from "@/lib/repository/sql-types";
import { tokenProtectionKeysFromEnv } from "@/lib/repository/token-protection";

type JsonRecord = Record<string, unknown>;

export interface LegacyPayload {
  schemaVersion: "papergrade-legacy-plan-v1";
  generatedAt: string;
  source: { filename: string; sha256: string; namespace: string };
  sourceCounts: Record<string, number>;
  state: DatabaseState;
  expectedTargetCounts: Record<string, number>;
  reconciliation: {
    studentCount: number;
    tolerance: number;
    mismatchCount: number;
    allTotalsMatch: boolean;
    studentTotals: {
      courseId: string;
      studentUserId: string;
      sourceTotal: number | null;
      targetTotal: number | null;
    }[];
  };
  errors: string[];
  warnings: string[];
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function sqlClient(client: PoolClient): SqlClient {
  return {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await client.query(statement, values);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
}

function assertRecord(value: unknown, label: string): asserts value is JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} 格式錯誤`);
}

export async function loadPlan(filename: string): Promise<{ payload: LegacyPayload; checksum: string }> {
  const envelope = JSON.parse(await readFile(filename, "utf8")) as unknown;
  assertRecord(envelope, "migration envelope");
  if (envelope.schemaVersion !== "papergrade-legacy-envelope-v1" ||
      typeof envelope.planChecksum !== "string" || typeof envelope.payload !== "string") {
    throw new Error("migration envelope 版本或欄位錯誤");
  }
  const actual = createHash("sha256").update(envelope.payload, "utf8").digest("hex");
  if (actual !== envelope.planChecksum) throw new Error("migration plan checksum 不一致，拒絕匯入");
  const payload = JSON.parse(envelope.payload) as LegacyPayload;
  if (payload.schemaVersion !== "papergrade-legacy-plan-v1" || !payload.state || !payload.source) {
    throw new Error("migration payload 版本或欄位錯誤");
  }
  const requiredArrays: (keyof DatabaseState)[] = [
    "users", "courses", "assessments", "papers", "grades", "templates", "auditEvents",
    "scanEvents", "discrepancyReports", "gradeChangeRequests", "attendanceRecords",
    "interactionRecords", "categoryWeights", "exportSnapshots", "groups", "groupMembers", "idempotency",
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(payload.state[key])) throw new Error(`migration state.${key} 必須是陣列`);
  }
  if (payload.errors.length || !payload.reconciliation.allTotalsMatch || payload.reconciliation.mismatchCount) {
    throw new Error("migration plan 未通過來源驗證或成績核對，拒絕匯入");
  }
  return { payload, checksum: envelope.planChecksum };
}

export function prepareState(payload: LegacyPayload): DatabaseState {
  const state = structuredClone(payload.state);
  // 舊 plan（加分帳本登場前產生）沒有 bonusRecords：遷移來源沒有加分帳本，補空陣列。
  if (!Array.isArray(state.bonusRecords)) state.bonusRecords = [];
  if (state.papers.length) throw new Error("legacy plan 不得夾帶明文 paper token");
  for (const course of state.courses) {
    const students = course.memberIds.filter((id) => state.users.find((user) => user.id === id)?.role === "student");
    const assessments = state.assessments.filter((item) => item.courseId === course.id);
    for (const studentUserId of students) {
      for (const assessment of assessments) {
        const idDigest = createHash("sha256")
          .update(`${payload.source.sha256}\0${course.id}\0${studentUserId}\0${assessment.id}`)
          .digest("hex").slice(0, 24);
        state.papers.push({
          id: `legacy-${payload.source.namespace}-paper-${idDigest}`,
          token: generateOpaqueToken(), studentUserId, courseId: course.id,
          assessmentId: assessment.id, version: 1, status: "active",
        } satisfies Paper);
      }
    }
    const actor = course.memberIds.map((id) => state.users.find((user) => user.id === id))
      .find((user) => user?.role === "teacher");
    if (!actor) throw new Error(`course ${course.id} 沒有可記錄遷移 audit 的教師`);
    state.auditEvents.push({
      id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
      action: "legacy.migration_verified", targetType: "migration",
      targetId: payload.source.sha256,
      oldValue: null,
      newValue: {
        sourceSha256: payload.source.sha256,
        sourceFilename: payload.source.filename,
        reconciliationStudentCount: payload.reconciliation.studentCount,
        expectedTargetCounts: payload.expectedTargetCounts,
      },
      note: "舊 SQLite 已通過逐生總成績核對並匯入。", createdAt: new Date().toISOString(),
    });
  }
  if (state.papers.length !== payload.expectedTargetCounts.papers) {
    throw new Error(`paper 產生數量不符：${state.papers.length} != ${payload.expectedTargetCounts.papers}`);
  }
  return state;
}

async function scopedTargetCounts(client: PoolClient, state: DatabaseState): Promise<Record<string, number>> {
  const userIds = state.users.map((item) => item.id);
  const courseIds = state.courses.map((item) => item.id);
  const scalar = async (statement: string, values: unknown[]) => Number(
    (await client.query<{ total: string | number }>(statement, values)).rows[0].total,
  );
  return {
    users: await scalar("SELECT COUNT(*) AS total FROM app_users WHERE id=ANY($1::text[])", [userIds]),
    courses: await scalar("SELECT COUNT(*) AS total FROM courses WHERE id=ANY($1::text[])", [courseIds]),
    courseMemberships: await scalar("SELECT COUNT(*) AS total FROM course_memberships WHERE course_id=ANY($1::text[])", [courseIds]),
    groups: await scalar("SELECT COUNT(*) AS total FROM student_groups WHERE course_id=ANY($1::text[])", [courseIds]),
    groupMembers: await scalar("SELECT COUNT(*) AS total FROM student_group_members m JOIN student_groups g ON g.id=m.group_id WHERE g.course_id=ANY($1::text[])", [courseIds]),
    assessments: await scalar("SELECT COUNT(*) AS total FROM assessments WHERE course_id=ANY($1::text[])", [courseIds]),
    grades: await scalar("SELECT COUNT(*) AS total FROM grades g JOIN assessments a ON a.id=g.assessment_id WHERE a.course_id=ANY($1::text[])", [courseIds]),
    categoryWeights: await scalar("SELECT COUNT(*) AS total FROM course_category_weights WHERE course_id=ANY($1::text[])", [courseIds]),
    attendanceRecords: await scalar("SELECT COUNT(*) AS total FROM attendance_records WHERE course_id=ANY($1::text[])", [courseIds]),
    interactionRecords: await scalar("SELECT COUNT(*) AS total FROM interaction_records WHERE course_id=ANY($1::text[])", [courseIds]),
    auditEvents: await scalar("SELECT COUNT(*) AS total FROM audit_events WHERE course_id=ANY($1::text[])", [courseIds]),
    papers: await scalar("SELECT COUNT(*) AS total FROM paper_instances WHERE course_id=ANY($1::text[])", [courseIds]),
  };
}

function verifyCounts(actual: Record<string, number>, expected: Record<string, number>) {
  const mismatches = Object.entries(expected).filter(([key, value]) => actual[key] !== value);
  if (mismatches.length) {
    throw new Error(`target count 核對失敗：${mismatches.map(([key, value]) => `${key}=${actual[key]} expected=${value}`).join(", ")}`);
  }
}

export function verifyStudentTotals(state: DatabaseState, payload: LegacyPayload) {
  const repo = createMemoryRepository(state);
  const tolerance = payload.reconciliation.tolerance;
  for (const expected of payload.reconciliation.studentTotals) {
    const actual = calculateStudentCourseGrade(repo, expected.courseId, expected.studentUserId).overallExact;
    if (actual == null && expected.sourceTotal == null) continue;
    if (actual == null || expected.sourceTotal == null || Math.abs(actual - expected.sourceTotal) > tolerance) {
      throw new Error(
        `student total 核對失敗：${expected.studentUserId} actual=${actual} source=${expected.sourceTotal}`,
      );
    }
  }
}

async function applyPlan(payload: LegacyPayload, checksum: string) {
  if (process.env.PAPERGRADE_ALLOW_LEGACY_IMPORT !== "1") {
    throw new Error("apply 模式需要 PAPERGRADE_ALLOW_LEGACY_IMPORT=1");
  }
  if (!process.env.DATABASE_URL) throw new Error("apply 模式需要 DATABASE_URL");
  const keys = tokenProtectionKeysFromEnv();
  const state = prepareState(payload);
  verifyStudentTotals(state, payload);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE READ WRITE");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["papergrade-legacy-import-v1"]);
    const migration = await client.query(
      "SELECT 1 FROM schema_migrations WHERE version='0011_assessment_code.sql'",
    );
    if (!migration.rowCount) throw new Error("請先執行 npm run db:migrate，套用到 0011_assessment_code.sql");
    const prior = await client.query(
      "SELECT id FROM legacy_migration_runs WHERE source_sha256=$1 OR plan_checksum=$2",
      [payload.source.sha256, checksum],
    );
    if (prior.rowCount) throw new Error("此來源或 plan 已匯入；為避免重複資料而拒絕重跑");
    const courseIds = state.courses.map((item) => item.id);
    const courses = await client.query("SELECT id FROM courses WHERE id=ANY($1::text[])", [courseIds]);
    if (courses.rowCount) throw new Error("目標 course id 已存在；拒絕覆寫或合併");
    const studentNumbers = state.users.filter((item) => item.role === "student").map((item) => item.studentId!);
    const conflicts = await client.query(
      "SELECT student_id FROM app_users WHERE student_id=ANY($1::text[])", [studentNumbers],
    );
    if (conflicts.rowCount) throw new Error("目標已有相同學號；請先處理 identity mapping 衝突");

    await seedDatabase(sqlClient(client), state, keys);
    const loaded = await loadDatabaseState(sqlClient(client), keys);
    const importedState: DatabaseState = {
      ...loaded,
      users: loaded.users.filter((item) => state.users.some((expected) => expected.id === item.id)),
      courses: loaded.courses.filter((item) => courseIds.includes(item.id)),
      assessments: loaded.assessments.filter((item) => courseIds.includes(item.courseId)),
      papers: loaded.papers.filter((item) => courseIds.includes(item.courseId)),
      grades: loaded.grades.filter((item) => state.grades.some((expected) => expected.id === item.id)),
      templates: loaded.templates.filter((item) => courseIds.includes(item.courseId)),
      auditEvents: loaded.auditEvents.filter((item) => courseIds.includes(item.courseId)),
      scanEvents: loaded.scanEvents.filter((item) => courseIds.includes(item.courseId)),
      discrepancyReports: loaded.discrepancyReports.filter((item) => courseIds.includes(item.courseId)),
      gradeChangeRequests: loaded.gradeChangeRequests.filter((item) => courseIds.includes(item.courseId)),
      attendanceRecords: loaded.attendanceRecords.filter((item) => courseIds.includes(item.courseId)),
      interactionRecords: loaded.interactionRecords.filter((item) => courseIds.includes(item.courseId)),
      categoryWeights: loaded.categoryWeights.filter((item) => courseIds.includes(item.courseId)),
      exportSnapshots: loaded.exportSnapshots.filter((item) => courseIds.includes(item.courseId)),
      groups: loaded.groups.filter((item) => courseIds.includes(item.courseId)),
      groupMembers: loaded.groupMembers.filter((item) => state.groupMembers.some((expected) => expected.id === item.id)),
      idempotency: [],
    };
    verifyStudentTotals(importedState, payload);
    const actualCounts = await scopedTargetCounts(client, state);
    verifyCounts(actualCounts, payload.expectedTargetCounts);
    const actor = state.users.find((item) => item.role === "teacher");
    if (!actor) throw new Error("migration plan 沒有教師 identity");
    const runId = randomUUID();
    await client.query(
      `INSERT INTO legacy_migration_runs
        (id, source_sha256, source_filename, plan_checksum, imported_course_ids,
         source_counts, target_counts, reconciliation, created_by, created_at, status)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,'verified')`,
      [runId, payload.source.sha256, path.basename(payload.source.filename), checksum,
        JSON.stringify(courseIds), JSON.stringify(payload.sourceCounts), JSON.stringify(actualCounts),
        JSON.stringify({ studentCount: payload.reconciliation.studentCount, mismatchCount: 0,
          tolerance: payload.reconciliation.tolerance }), actor.id, new Date().toISOString()],
    );
    await client.query("COMMIT");
    return { runId, actualCounts, importedCourseIds: courseIds };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const planFile = argument("--plan");
  if (!planFile) throw new Error("用法：npm run legacy:import -- --plan <plan.json> [--apply]");
  const { payload, checksum } = await loadPlan(path.resolve(planFile));
  if (!process.argv.includes("--apply")) {
    console.log(JSON.stringify({
      ok: true, mode: "dry-run", sourceSha256: payload.source.sha256,
      planChecksum: checksum, expectedTargetCounts: payload.expectedTargetCounts,
      reconciliation: { studentCount: payload.reconciliation.studentCount, mismatchCount: 0 },
      warnings: payload.warnings,
    }));
    return;
  }
  const result = await applyPlan(payload, checksum);
  console.log(JSON.stringify({ ok: true, mode: "apply", sourceSha256: payload.source.sha256,
    planChecksum: checksum, ...result }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  });
}
