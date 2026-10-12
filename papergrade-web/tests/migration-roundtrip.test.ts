import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { createBonus } from "@/lib/domain/bonus-service";
import { calculateStudentCourseGrade } from "@/lib/domain/course-grade-service";
import { fromTicks, toTicks } from "@/lib/domain/decimal";
import { isLeaveBypassed } from "@/lib/domain/academic-policy-service";
import { activeAttendanceOn, attendanceSummaryForStudent, revokeAttendance } from "@/lib/domain/attendance-service";
import { createMemoryRepository } from "@/lib/repository/memory";
import { loadDatabaseState, seedDatabase, withSqlSnapshotRepository } from "@/lib/repository/postgres-snapshot";
import type { DatabaseState } from "@/lib/domain/types";
import type { SqlClient } from "@/lib/repository/sql-types";
import { protectToken, type TokenProtectionKeys } from "@/lib/repository/token-protection";
import { loadPlan, prepareState } from "@/scripts/import-legacy-plan";

/**
 * 0015（課堂加分帳本＋出缺勤有效狀態）的 migration round-trip 守門測試。
 *
 * 要證明的不是「新寫入路徑能寫進去」（那由 postgres-repository.test.ts 覆蓋），
 * 而是**套用 0015 前後，既有資料一筆都沒被改動**：
 *   1. grades／paper_instances／interaction_records／attendance_records 筆數與欄位值逐欄相同。
 *   2. 舊 plan（加分帳本登場前產生、沒有 bonusRecords 鍵）匯入時補成空陣列而非 undefined。
 *   3. attendance 的 status 欄位不改變既有 recordType 語意；isLeaveBypassed 仍只讀有效紀錄。
 *   4. 加分以 0.01 整數刻度累加，0.1 + 0.2 型小數不漂移（DB 端 numeric 也要精確）。
 *
 * 全部只用 PGlite（記憶體），不碰正式 PostgreSQL、不碰展示站。
 */

const keys: TokenProtectionKeys = {
  encryptionKey: Buffer.alloc(32, 101),
  lookupKey: Buffer.alloc(32, 103),
};

const MIGRATION_DIR = path.resolve(process.cwd(), "db/migrations");
const MIGRATION_0015 = "0015_classroom_bonuses_and_attendance_status.sql";
const LEGACY_COURSE = "course-legacy-la-1151";

function sqlClient(queryable: Pick<PGlite | Transaction, "query">): SqlClient {
  return {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await queryable.query<T>(statement, values);
      return { rows: result.rows, affectedRows: result.affectedRows };
    },
  };
}

async function migrationFiles(): Promise<string[]> {
  return (await readdir(MIGRATION_DIR)).filter((file) => file.endsWith(".sql")).sort();
}

async function applyMigrations(database: PGlite, files: string[]): Promise<void> {
  for (const file of files) {
    await database.exec(await readFile(path.join(MIGRATION_DIR, file), "utf8"));
  }
}

/**
 * 以 0015 **之前**的欄位形態寫入既有資料（刻意不寫 status／bonus 相關欄位），
 * 這樣 0015 之後讀回來的值才是「預設值＋未被覆寫」的真實證據。
 */
async function seedLegacyRows(database: PGlite): Promise<void> {
  const now = "2026-04-25T08:00:00.000Z";
  await database.transaction(async (tx) => {
    for (const [id, name, role, studentId] of [
      ["user-legacy-teacher", "陳老師", "teacher", null],
      ["user-legacy-ta", "助教余", "assistant", null],
      ["user-legacy-s1", "學生甲", "student", "113599001"],
      ["user-legacy-s2", "學生乙", "student", "113599002"],
    ] as const) {
      await tx.query(
        "INSERT INTO app_users (id, display_name, default_role, student_id) VALUES ($1,$2,$3,$4)",
        [id, name, role, studentId],
      );
    }
    await tx.query("INSERT INTO courses (id, name, term) VALUES ($1,$2,$3)", [LEGACY_COURSE, "線性代數", "115-1"]);
    for (const [userId, role] of [
      ["user-legacy-teacher", "teacher"], ["user-legacy-ta", "assistant"],
      ["user-legacy-s1", "student"], ["user-legacy-s2", "student"],
    ] as const) {
      await tx.query(
        "INSERT INTO course_memberships (course_id, user_id, role) VALUES ($1,$2,$3)",
        [LEGACY_COURSE, userId, role],
      );
    }
    await tx.query(
      `INSERT INTO assessments
         (id, course_id, code, title, category, max_score, weight, risk_threshold,
          lesson_date, results_state, results_published_at, results_published_by, publication_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'published',$10,$11,1)`,
      [
        "assessment-legacy-w1", LEGACY_COURSE, "LA-W01", "第 1 週學習單", "worksheet", 10, 10, 6,
        "2026-04-13", now, "user-legacy-teacher",
      ],
    );
    await tx.query(
      `INSERT INTO assessments
         (id, course_id, code, title, category, max_score, weight, risk_threshold,
          results_state, results_published_at, results_published_by, publication_version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'published',$9,$10,1)`,
      [
        "assessment-legacy-q1", LEGACY_COURSE, "LA-QZ1", "第一節隨堂測驗", "worksheet", 20, 10, 12,
        now, "user-legacy-teacher",
      ],
    );
    for (const [id, studentUserId, assessmentId, tokenBody] of [
      ["paper-legacy-1", "user-legacy-s1", "assessment-legacy-w1", "7K9M3QW2XA"],
      ["paper-legacy-2", "user-legacy-s2", "assessment-legacy-w1", "M4R8YC6TQP"],
      ["paper-legacy-3", "user-legacy-s1", "assessment-legacy-q1", "B8T4MK7WQH"],
      ["paper-legacy-4", "user-legacy-s2", "assessment-legacy-q1", "N3Y7RC9KXF"],
    ] as const) {
      const token = protectToken(`PGD:${tokenBody}`, keys);
      await tx.query(
        `INSERT INTO paper_instances
           (id, student_user_id, course_id, assessment_id, token_lookup_hash, token_ciphertext,
            token_iv, token_auth_tag, token_hint, version, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,'active')`,
        [id, studentUserId, LEGACY_COURSE, assessmentId, token.lookupHash, token.ciphertext,
          token.iv, token.authTag, token.hint],
      );
    }
    for (const [id, studentUserId, assessmentId, score] of [
      ["grade-legacy-s1-w1", "user-legacy-s1", "assessment-legacy-w1", 8],
      ["grade-legacy-s1-q1", "user-legacy-s1", "assessment-legacy-q1", 16],
      ["grade-legacy-s2-w1", "user-legacy-s2", "assessment-legacy-w1", 5],
    ] as const) {
      await tx.query(
        `INSERT INTO grades
           (id, student_user_id, assessment_id, score, status, version, updated_at, updated_by)
         VALUES ($1,$2,$3,$4,'normal',1,$5,'user-legacy-ta')`,
        [id, studentUserId, assessmentId, score, now],
      );
    }
    // 0007 的唯一鍵含 record_type：舊資料允許同日多狀態（absent + leave 並存）。
    for (const [id, studentUserId, date, recordType, note] of [
      ["att-legacy-1", "user-legacy-s1", "2026-04-13", "leave", "核准病假"],
      ["att-legacy-2", "user-legacy-s2", "2026-04-13", "absent", "未交學習單"],
      ["att-legacy-3", "user-legacy-s2", "2026-04-20", "late", "延遲到班"],
      ["att-legacy-4", "user-legacy-s1", "2026-04-20", "absent", "舊資料歧義"],
      ["att-legacy-5", "user-legacy-s1", "2026-04-20", "leave", "舊資料歧義"],
    ] as const) {
      await tx.query(
        `INSERT INTO attendance_records
           (id, course_id, student_user_id, attendance_date, record_type, note, recorded_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, LEGACY_COURSE, studentUserId, date, recordType, note, "user-legacy-ta", now],
      );
    }
    // 類別權重：沒有權重的課程學期加分只會待採計，這裡要的是真實形態。
    for (const [id, category, weight] of [
      ["weight-legacy-worksheet", "worksheet", 20],
      ["weight-legacy-interaction", "interaction", 10],
    ] as const) {
      await tx.query(
        `INSERT INTO course_category_weights
           (id, course_id, category, weight, version, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,1,'user-legacy-teacher',$5)`,
        [id, LEGACY_COURSE, category, weight, now],
      );
    }
    // 小數互動點數：0.1／0.2／0.5 是 0.1+0.2 型漂移的來源資料。
    for (const [id, studentUserId, date, score] of [
      ["int-legacy-1", "user-legacy-s1", "2026-04-13", 0.1],
      ["int-legacy-2", "user-legacy-s1", "2026-04-15", 0.2],
      ["int-legacy-3", "user-legacy-s1", "2026-04-17", 0.5],
    ] as const) {
      await tx.query(
        `INSERT INTO interaction_records
           (id, course_id, student_user_id, interaction_date, score, note, recorded_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, LEGACY_COURSE, studentUserId, date, score, "舉手發言", "user-legacy-ta", now],
      );
    }
  });
}

/** 0015 之前就存在的欄位，逐欄取回成可比對的字串快照。 */
async function legacyShapeSnapshot(database: PGlite): Promise<Record<string, string[]>> {
  const queries: Record<string, string> = {
    grades: `SELECT id, student_user_id, assessment_id, score, status, version, updated_at, updated_by,
                    locked, locked_at
             FROM grades ORDER BY id`,
    papers: `SELECT id, student_user_id, course_id, assessment_id, token_lookup_hash, token_ciphertext,
                    token_iv, token_auth_tag, token_hint, version, status,
                    superseded_by_paper_id, status_reason, status_changed_at, status_changed_by
             FROM paper_instances ORDER BY id`,
    interactionRecords: `SELECT id, course_id, student_user_id, interaction_date, score, note, recorded_by, created_at
                         FROM interaction_records ORDER BY id`,
    attendanceRecords: `SELECT id, course_id, student_user_id, attendance_date, record_type, note, recorded_by, created_at
                        FROM attendance_records ORDER BY id`,
  };
  const snapshot: Record<string, string[]> = {};
  for (const [key, statement] of Object.entries(queries)) {
    const result = await database.query<Record<string, unknown>>(statement);
    snapshot[key] = result.rows.map((row) => JSON.stringify(row));
  }
  return snapshot;
}

function repoFor(state: DatabaseState) {
  // 唯讀 domain 檢查用：memory repository 直接吃 loadDatabaseState 的快照。
  return createMemoryRepository(state);
}

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("0015 migration round-trip（既有記錄不變）", () => {
  it("套用 0015 前後，grades／paper_instances／互動／出缺勤筆數與欄位值逐欄相同", async () => {
    const files = await migrationFiles();
    expect(files).toContain(MIGRATION_0015);
    const beforeFiles = files.filter((file) => file !== MIGRATION_0015);

    const database = new PGlite();
    await applyMigrations(database, beforeFiles);
    await seedLegacyRows(database);

    // 0015 前：bonus_records 不存在、audit target_type 不接受 'bonus'。
    await expect(database.query("SELECT 1 FROM bonus_records")).rejects.toThrow();
    const bonusAuditProbe =
      `INSERT INTO audit_events (id, course_id, actor_id, actor_name, action, target_type, target_id, note, created_at)
       VALUES ('audit-bonus-probe',$1,'user-legacy-ta','助教余','bonus.created','bonus','probe','',NOW())`;
    await expect(database.query(bonusAuditProbe, [LEGACY_COURSE])).rejects.toThrow();

    const before = await legacyShapeSnapshot(database);
    expect(before.grades).toHaveLength(3);
    expect(before.papers).toHaveLength(4);
    expect(before.interactionRecords).toHaveLength(3);
    expect(before.attendanceRecords).toHaveLength(5);

    await database.exec(await readFile(path.join(MIGRATION_DIR, MIGRATION_0015), "utf8"));

    const after = await legacyShapeSnapshot(database);
    expect(after).toEqual(before);

    // 新增欄位只補預設值，不得把既有事件判成非 active 或指向別筆。
    const status = await database.query<{ total: string; active: string; touched: string }>(
      `SELECT COUNT(*)::text AS total,
              COUNT(*) FILTER (WHERE status = 'active')::text AS active,
              COUNT(*) FILTER (WHERE superseded_by IS NOT NULL OR change_reason IS NOT NULL
                                 OR changed_at IS NOT NULL OR changed_by IS NOT NULL)::text AS touched
       FROM attendance_records`,
    );
    expect(status.rows[0]).toEqual({ total: "5", active: "5", touched: "0" });

    const bonuses = await database.query<{ total: string }>("SELECT COUNT(*)::text AS total FROM bonus_records");
    expect(bonuses.rows[0].total).toBe("0");

    // 0015 之後 'bonus' 才進得了 audit_events（加分帳本的 audit 才落得下去）。
    await database.query(bonusAuditProbe, [LEGACY_COURSE]);

    // 0007 的 record_type CHECK 未被 0015 鬆動。
    await expect(database.query(
      `INSERT INTO attendance_records
         (id, course_id, student_user_id, attendance_date, record_type, note, recorded_by, created_at)
       VALUES ('att-legacy-bad',$1,'user-legacy-s2','2026-04-27','excused','不該被允許','user-legacy-ta',NOW())`,
      [LEGACY_COURSE],
    )).rejects.toThrow();
    await database.close();
  });

  it("0015 後既有請假仍免計、同日多狀態仍是歧義，撤銷才停止免計", async () => {
    const database = new PGlite();
    await applyMigrations(database, await migrationFiles());
    await seedLegacyRows(database);

    let state = await loadDatabaseState(sqlClient(database), keys);
    const legacyAttendance = state.attendanceRecords.filter((item) => item.courseId === LEGACY_COURSE);
    expect(legacyAttendance).toHaveLength(5);
    // 沒有 status 的舊列讀出來必須是 active，而不是 undefined／null。
    expect(legacyAttendance.every((item) => item.status === "active")).toBe(true);
    expect(legacyAttendance.every((item) => item.supersededBy === undefined)).toBe(true);

    const hw1 = state.assessments.find((item) => item.id === "assessment-legacy-w1")!;
    expect(isLeaveBypassed(repoFor(state), "user-legacy-s1", hw1)).toBe(true);

    // 舊資料允許的 absent+leave 同日並存：0015 不默默清掉，仍列為歧義要求明確處理。
    const summary = attendanceSummaryForStudent(repoFor(state), LEGACY_COURSE, "user-legacy-s1");
    expect(summary.leave).toBe(2);
    expect(summary.absent).toBe(1);
    expect(summary.ambiguousDates).toEqual(["2026-04-20"]);

    // 撤銷該筆 leave → status=revoked，免計失效，但 record_type 與原值保留。
    await database.transaction(async (tx) => {
      await withSqlSnapshotRepository(sqlClient(tx), "write", keys, (repo) =>
        revokeAttendance(repo, repo.findUser("user-legacy-teacher")!, "att-legacy-1",
          { reason: "假單撤銷", idempotencyKey: "rt-revoke-leave" }));
    });

    state = await loadDatabaseState(sqlClient(database), keys);
    const revoked = state.attendanceRecords.find((item) => item.id === "att-legacy-1")!;
    expect(revoked).toMatchObject({ status: "revoked", recordType: "leave", note: "核准病假" });
    expect(isLeaveBypassed(repoFor(state), "user-legacy-s1", hw1)).toBe(false);
    expect(activeAttendanceOn(repoFor(state), LEGACY_COURSE, "user-legacy-s1", "2026-04-13")).toHaveLength(0);
    // 其他既有事件一筆都沒被牽動。
    expect(state.attendanceRecords.filter((item) => item.courseId === LEGACY_COURSE)).toHaveLength(5);
    expect(state.grades.filter((item) => item.id.startsWith("grade-legacy-"))).toHaveLength(3);
    expect(state.papers.filter((item) => item.courseId === LEGACY_COURSE)).toHaveLength(4);
    await database.close();
  });

  it("舊 plan（無 bonusRecords 鍵）匯入時補成空陣列，且能寫進 0015 後的結構", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "papergrade-roundtrip-"));
    temporaryDirectories.push(directory);
    const planFile = path.join(directory, "plan.json");

    const payload = {
      schemaVersion: "papergrade-legacy-plan-v1",
      generatedAt: "2026-04-25T08:00:00.000Z",
      source: { filename: "grades.db", sha256: "a".repeat(64), namespace: "roundtrip-test" },
      sourceCounts: { students: 1 },
      state: {
        users: [
          { id: "user-lp-teacher", displayName: "陳老師", role: "teacher" },
          { id: "user-lp-ta", displayName: "助教余", role: "assistant" },
          { id: "user-lp-s1", displayName: "學生甲", role: "student", studentId: "113599009" },
        ],
        courses: [{
          id: "course-legacy-plan", name: "線性代數", term: "115-1", timezone: "Asia/Taipei",
          memberIds: ["user-lp-s1", "user-lp-ta", "user-lp-teacher"],
          gradeLockOnSave: false, gradeChangeApprovalThreshold: null, isLocked: false, policyVersion: 1,
        }],
        assessments: [{
          id: "assessment-lp-w1", courseId: "course-legacy-plan", code: "LA-W01", title: "第 1 週學習單",
          category: "worksheet", maxScore: 100, weight: 10, riskThreshold: 60,
          resultsState: "published", resultsPublishedAt: "2026-04-25T08:00:00.000Z",
          resultsPublishedBy: "user-lp-teacher", publicationVersion: 1,
        }],
        papers: [],
        grades: [],
        templates: [],
        auditEvents: [],
        scanEvents: [],
        discrepancyReports: [],
        gradeChangeRequests: [],
        // 舊 plan 的出缺勤列沒有 status 欄位：匯入後必須落成 active。
        attendanceRecords: [{
          id: "att-lp-1", courseId: "course-legacy-plan", studentUserId: "user-lp-s1",
          date: "2026-04-13", recordType: "leave", note: "核准病假",
          recordedBy: "user-lp-ta", createdAt: "2026-04-25T08:00:00.000Z",
        }],
        interactionRecords: [],
        categoryWeights: [],
        exportSnapshots: [],
        groups: [],
        groupMembers: [],
        idempotency: [],
      },
      expectedTargetCounts: { papers: 1 },
      reconciliation: {
        studentCount: 1, tolerance: 0.01, mismatchCount: 0, allTotalsMatch: true, studentTotals: [],
      },
      errors: [],
      warnings: [],
    };
    // 加分帳本登場前的 plan 形態：根本沒有 bonusRecords 這個鍵。
    expect("bonusRecords" in payload.state).toBe(false);

    const encoded = JSON.stringify(payload);
    await writeFile(planFile, JSON.stringify({
      schemaVersion: "papergrade-legacy-envelope-v1",
      planChecksum: createHash("sha256").update(encoded, "utf8").digest("hex"),
      payload: encoded,
    }), "utf8");

    const loaded = await loadPlan(planFile);
    const prepared = prepareState(loaded.payload);
    expect(Array.isArray(prepared.bonusRecords)).toBe(true);
    expect(prepared.bonusRecords).toEqual([]);
    // 守住的關鍵：補空陣列是在 clone 上做，不能把原 payload 也改壞。
    expect(loaded.payload.state.bonusRecords).toBeUndefined();

    const database = new PGlite();
    await applyMigrations(database, await migrationFiles());
    await database.transaction(async (tx) => {
      await seedDatabase(sqlClient(tx), prepared, keys);
    });
    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.bonusRecords).toEqual([]);
    expect(state.papers).toHaveLength(1);
    expect(state.attendanceRecords).toHaveLength(1);
    expect(state.attendanceRecords[0]).toMatchObject({ id: "att-lp-1", recordType: "leave", status: "active" });
    await database.close();
  });

  it("加分以 0.01 整數刻度累加：0.1+0.2 型小數在刻度與 numeric 兩端都不漂移", async () => {
    // 先證明浮點直加會漂移，再證明整數刻度不會。
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(fromTicks(toTicks(0.1) + toTicks(0.2))).toBe(0.3);
    expect(toTicks(0.1) + toTicks(0.2) + toTicks(0.5)).toBe(80);

    const database = new PGlite();
    await applyMigrations(database, await migrationFiles());
    await seedLegacyRows(database);

    for (const key of ["rt-bonus-1", "rt-bonus-2", "rt-bonus-3"]) {
      await database.transaction(async (tx) => {
        await withSqlSnapshotRepository(sqlClient(tx), "write", keys, (repo) =>
          createBonus(repo, repo.findUser("user-legacy-ta")!, {
            courseId: LEGACY_COURSE, studentUserId: "user-legacy-s1", date: "2026-04-27",
            target: "semester", points: 0.1, reason: "課堂回答", idempotencyKey: key,
          }));
      });
    }

    // DB 端 numeric 總和必須正好 0.3，不是 0.30000000000000004。
    const sums = await database.query<{ paper_sum: string; system_sum: string; total: string }>(
      `SELECT sum(points_paper)::text AS paper_sum, sum(points_system)::text AS system_sum,
              COUNT(*)::text AS total
       FROM bonus_records WHERE course_id = $1`,
      [LEGACY_COURSE],
    );
    expect(sums.rows[0]).toEqual({ paper_sum: "0.3", system_sum: "0.3", total: "3" });

    const state = await loadDatabaseState(sqlClient(database), keys);
    const result = calculateStudentCourseGrade(repoFor(state), LEGACY_COURSE, "user-legacy-s1");
    expect(result.bonusSummary.semester).toBe(0.3);
    // 既有互動 0.1+0.2+0.5 也必須正好 0.8。
    const interaction = result.categories.find((item) => item.category === "interaction")!;
    expect(interaction.score).toBe(0.8);
    expect(interaction.exactScore).toBe(0.8);
    await database.close();
  });
});
