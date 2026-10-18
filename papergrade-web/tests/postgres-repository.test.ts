import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { recordGrade } from "@/lib/domain/grade-service";
import { reviewGradeChangeRequest, updateCourseGovernance } from "@/lib/domain/grade-governance-service";
import { publicationPreview, recordAttendance, setAssessmentPublication } from "@/lib/domain/academic-policy-service";
import { createCourseGradeExport } from "@/lib/domain/export-service";
import { createBonus, revokeBonus } from "@/lib/domain/bonus-service";
import { applyTemplate, createTemplate } from "@/lib/domain/template-service";
import { reissuePaper } from "@/lib/domain/paper-lifecycle-service";
import { createDiscrepancyReport, resolveDiscrepancyReport } from "@/lib/domain/discrepancy-service";
import { tokenFromBody } from "@/lib/domain/token";
import { loadDatabaseState, seedDatabase, withSqlSnapshotRepository } from "@/lib/repository/postgres-snapshot";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";
import type { SqlClient } from "@/lib/repository/sql-types";
import type { TokenProtectionKeys } from "@/lib/repository/token-protection";

const keys: TokenProtectionKeys = {
  encryptionKey: Buffer.alloc(32, 7),
  lookupKey: Buffer.alloc(32, 19),
};

function sqlClient(queryable: Pick<PGlite | Transaction, "query">): SqlClient {
  return {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await queryable.query<T>(statement, values);
      return { rows: result.rows, affectedRows: result.affectedRows };
    },
  };
}

describe("PostgreSQL snapshot repository", () => {
  let database: PGlite;

  beforeEach(async () => {
    database = new PGlite();
    // 與 scripts/migrate.ts 相同：直接讀目錄，新增 migration 不會讓測試清單過時。
    const migrations = (await readdir(path.resolve(process.cwd(), "db/migrations")))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of migrations) {
      await database.exec(await readFile(path.resolve(process.cwd(), "db/migrations", file), "utf8"));
    }
    await database.transaction(async (transaction) => {
      await seedDatabase(sqlClient(transaction), makeSeedState(), keys);
    });
  });

  it("persists a grade, idempotency record, and audit atomically", async () => {
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const ta = repo.findUser("user-ta")!;
        return recordGrade(repo, ta, {
          token: tokenFromBody("Q5X9CV2JRL"), score: 8, expectedVersion: 0,
          confirmOverwrite: false, idempotencyKey: "postgres-grade-1",
        });
      });
    });

    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.grades.find((grade) => grade.studentUserId === "user-david" && grade.assessmentId === "assessment-hw1"))
      .toMatchObject({ score: 8, version: 1 });
    expect(state.auditEvents).toHaveLength(1);
    expect(state.idempotency).toHaveLength(1);
  });

  it("persists the human-readable assessment code", async () => {
    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.assessments.find((item) => item.id === "assessment-hw1")?.code).toBe("MG-HW1");
    expect(state.assessments.find((item) => item.id === "assessment-quiz1")?.code).toBe("MG-QZ1");
  });

  it("enforces the assessment code format and per-course uniqueness", async () => {
    // 小寫被 CHECK 擋掉：代碼會印在紙上、由人眼判讀，必須大寫。
    await expect(database.query(
      `INSERT INTO assessments (id, course_id, code, title, category, max_score, weight,
         risk_threshold, results_state, publication_version)
       VALUES ('assessment-lower', $1, 'la-w05', '小寫代碼', 'worksheet', 10, 10, 6, 'draft', 1)`,
      [DEMO_COURSE_ID],
    )).rejects.toThrow();

    // 同一門課代碼唯一：掃描器以「代碼 + token」定位評量，重複即歧義。
    await expect(database.query(
      `INSERT INTO assessments (id, course_id, code, title, category, max_score, weight,
         risk_threshold, results_state, publication_version)
       VALUES ('assessment-dup', $1, 'MG-HW1', '重複代碼', 'worksheet', 10, 10, 6, 'draft', 1)`,
      [DEMO_COURSE_ID],
    )).rejects.toThrow();

    // 代碼可空：既有評量沒有代碼時不強制回填。
    const nullable = await database.query<{ code: string | null }>(
      `INSERT INTO assessments (id, course_id, code, title, category, max_score, weight,
         risk_threshold, results_state, publication_version)
       VALUES ('assessment-nocode', $1, NULL, '無代碼', 'worksheet', 10, 10, 6, 'draft', 1)
       RETURNING code`,
      [DEMO_COURSE_ID],
    );
    expect(nullable.rows[0].code).toBeNull();
  });

  it("never stores a raw paper token and detects a wrong encryption key", async () => {
    const rawToken = tokenFromBody("7K9M3QW2XA");
    const stored = await database.query<Record<string, unknown>>(
      `SELECT token_lookup_hash, token_ciphertext, token_iv, token_auth_tag
       FROM paper_instances WHERE id = 'paper-1'`,
    );
    expect(JSON.stringify(stored.rows[0])).not.toContain(rawToken);
    expect(String(stored.rows[0].token_lookup_hash)).toMatch(/^[0-9a-f]{64}$/);

    await expect(loadDatabaseState(sqlClient(database), {
      encryptionKey: Buffer.alloc(32, 8), lookupKey: keys.lookupKey,
    })).rejects.toMatchObject({ code: "CONFIGURATION_ERROR" });
  });

  it("rolls back the full domain write when the transaction fails", async () => {
    await expect(database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const ta = repo.findUser("user-ta")!;
        return recordGrade(repo, ta, {
          token: tokenFromBody("Q5X9CV2JRL"), score: 6, expectedVersion: 0,
          confirmOverwrite: false, idempotencyKey: "must-roll-back",
        });
      });
      throw new Error("simulated downstream failure");
    })).rejects.toThrow("simulated downstream failure");

    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.grades.find((grade) => grade.studentUserId === "user-david" && grade.assessmentId === "assessment-hw1"))
      .toBeUndefined();
    expect(state.auditEvents).toHaveLength(0);
    expect(state.idempotency).toHaveLength(0);
  });

  it("persists a template application and all generated papers together", async () => {
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const teacher = repo.findUser("user-teacher")!;
        const template = createTemplate(repo, teacher, DEMO_COURSE_ID, {
          name: "第五週學習單", description: "課後掃碼登分", assessmentTitle: "第 5 週作業（10/5）",
          category: "worksheet", maxScore: 100, weight: 1, riskThreshold: 60, lessonDate: "2026-10-05",
        });
        return applyTemplate(repo, teacher, template.id, 1, "postgres-template-1", "第 5 週作業（10/5）");
      });
    });

    const state = await loadDatabaseState(sqlClient(database), keys);
    const assessment = state.assessments.find((item) => item.title === "第 5 週作業（10/5）");
    expect(assessment).toBeDefined();
    expect(assessment?.lessonDate).toBe("2026-10-05");
    expect(state.templates.find((item) => item.name === "第五週學習單")?.lessonDate).toBe("2026-10-05");
    expect(state.papers.filter((paper) => paper.assessmentId === assessment?.id)).toHaveLength(4);
    expect(state.auditEvents).toHaveLength(2);
  });

  it("atomically supersedes an old QR and protects the replacement token", async () => {
    let replacementToken = "";
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const result = reissuePaper(
          repo, repo.findUser("user-teacher")!, "paper-1", 1,
          "原卷遺失，核准補印", "postgres-reissue-1",
        );
        replacementToken = result.paper.token!;
        return result;
      });
    });

    const state = await loadDatabaseState(sqlClient(database), keys);
    const oldPaper = state.papers.find((paper) => paper.id === "paper-1");
    const replacement = state.papers.find((paper) => paper.token === replacementToken);
    expect(oldPaper).toMatchObject({ status: "superseded", supersededByPaperId: replacement?.id });
    expect(replacement).toMatchObject({ status: "active", version: 2 });
    const idempotency = await database.query<Record<string, unknown>>(
      "SELECT response::text AS response FROM idempotency_records WHERE key = 'postgres-reissue-1'",
    );
    expect(String(idempotency.rows[0].response)).not.toContain(replacementToken);
  });

  it("persists and resolves a student discrepancy without mutating the grade", async () => {
    let reportId = "";
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const created = createDiscrepancyReport(
          repo, repo.findUser("user-amy")!, tokenFromBody("7K9M3QW2XA"),
          9, "紙本為 9 分", "postgres-discrepancy-1",
        );
        reportId = created.report.id;
      });
    });
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        resolveDiscrepancyReport(
          repo, repo.findUser("user-teacher")!, reportId, "resolved", "已核對原始紙本",
        );
      });
    });
    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.discrepancyReports[0]).toMatchObject({ id: reportId, status: "resolved" });
    expect(state.grades.find((grade) => grade.id === "grade-amy-hw")?.score).toBe(8);
    expect(state.auditEvents.map((event) => event.action)).toEqual([
      "discrepancy.created", "discrepancy.resolved",
    ]);
  });

  it("persists policy, queues a threshold change, and applies it only after review", async () => {
    let requestId = "";
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const teacher = repo.findUser("user-teacher")!;
        updateCourseGovernance(repo, teacher, DEMO_COURSE_ID, {
          expectedVersion: 1,
          gradeLockOnSave: true,
          gradeChangeApprovalThreshold: 2,
          isLocked: false,
          reason: "期末改分治理測試",
        });
        const result = recordGrade(repo, repo.findUser("user-ta")!, {
          token: tokenFromBody("7K9M3QW2XA"), score: 4, expectedVersion: 1,
          confirmOverwrite: true, note: "紙本複核後更正", idempotencyKey: "postgres-change-request",
        });
        requestId = result.pendingRequest!.id;
        expect(result).toMatchObject({ outcome: "pending_approval", grade: { score: 8, version: 1 } });
      });
    });

    let state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.courses[0]).toMatchObject({
      gradeLockOnSave: true, gradeChangeApprovalThreshold: 2, policyVersion: 2,
    });
    expect(state.gradeChangeRequests[0]).toMatchObject({ id: requestId, status: "pending", newScore: 4 });
    expect(state.grades.find((grade) => grade.id === "grade-amy-hw")).toMatchObject({ score: 8, version: 1 });

    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        reviewGradeChangeRequest(
          repo, repo.findUser("user-teacher")!, requestId,
          "approved", "核准紙本更正", "postgres-review-request",
        );
      });
    });

    state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.gradeChangeRequests[0]).toMatchObject({ status: "approved", reviewedBy: "user-teacher" });
    expect(state.grades.find((grade) => grade.id === "grade-amy-hw"))
      .toMatchObject({ score: 4, version: 2, locked: true });
    const stored = await database.query<Record<string, unknown>>(
      "SELECT status, new_score, grade_version FROM grade_change_requests WHERE id = $1", [requestId],
    );
    expect(stored.rows[0]).toMatchObject({ status: "approved", new_score: 4, grade_version: 1 });
  });

  it("persists attendance and publication withdrawal in one academic-policy transaction", async () => {
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const teacher = repo.findUser("user-teacher")!;
        recordAttendance(repo, teacher, {
          courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-10",
          recordType: "leave", note: "核准病假", idempotencyKey: "postgres-attendance",
        });
        const preview = publicationPreview(repo, teacher, "assessment-hw1");
        setAssessmentPublication(repo, teacher, "assessment-hw1", {
          publish: false, expectedVersion: 1, previewChecksum: preview.checksum,
          reason: "重新核對成績", idempotencyKey: "postgres-withdraw",
        });
      });
    });

    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.attendanceRecords[0]).toMatchObject({
      studentUserId: "user-amy", date: "2026-07-10", recordType: "leave",
    });
    expect(state.assessments.find((item) => item.id === "assessment-hw1"))
      .toMatchObject({ resultsState: "draft", publicationVersion: 2 });
    expect(state.auditEvents.map((item) => item.action)).toEqual([
      "attendance.recorded", "assessment.results_withdrawn",
    ]);
  });

  it("persists category weights and an export audit snapshot", async () => {
    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const teacher = repo.findUser("user-teacher")!;
        const exported = createCourseGradeExport(
          repo, teacher, DEMO_COURSE_ID, new Date("2026-07-16T08:00:00.000Z"),
        );
        expect(exported.snapshot.rowCount).toBe(4);
      });
    });
    const state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.categoryWeights).toHaveLength(2);
    expect(state.exportSnapshots[0]).toMatchObject({ format: "csv", rowCount: 4 });
    expect(state.auditEvents[0]).toMatchObject({ action: "course.grades_exported", targetType: "export" });
  });

  it("persists the bonus ledger: grants, idempotent replay, and revocation that keeps history", async () => {
    const grant = {
      courseId: DEMO_COURSE_ID,
      studentUserId: "user-david",
      date: "2026-10-12",
      target: "assessment",
      assessmentId: "assessment-hw1",
      points: 1.5,
      reason: "主動上台黑板解題",
      idempotencyKey: "pg-bonus-grant",
    } as const;

    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const ta = repo.findUser("user-ta")!;
        const first = createBonus(repo, ta, grant);
        expect(first.idempotentReplay).toBe(false);
        const replay = createBonus(repo, ta, grant);
        expect(replay.idempotentReplay).toBe(true);
        expect(replay.bonus.id).toBe(first.bonus.id);
        createBonus(repo, ta, {
          courseId: DEMO_COURSE_ID, studentUserId: "user-david", date: "2026-10-12",
          target: "semester", points: 2, reason: "期末專案額外貢獻", idempotencyKey: "pg-bonus-semester",
        });
        createBonus(repo, ta, {
          courseId: DEMO_COURSE_ID, studentUserId: "user-david", date: "2026-10-12",
          target: "interaction", points: 0.5, reason: "課堂提問", idempotencyKey: "pg-bonus-interaction",
        });
      });
    });

    let state = await loadDatabaseState(sqlClient(database), keys);
    expect(state.bonusRecords).toHaveLength(3);
    const assessmentBonus = state.bonusRecords.find((bonus) => bonus.target === "assessment")!;
    expect(assessmentBonus).toMatchObject({
      pointsPaper: 1.5, pointsSystem: 1.5, paperMaxScore: 10, systemMaxScore: 10,
      status: "active", version: 1, recordedBy: "user-ta",
    });
    expect(state.auditEvents.filter((event) => event.action === "bonus.created")).toHaveLength(3);

    await database.transaction(async (transaction) => {
      await withSqlSnapshotRepository(sqlClient(transaction), "write", keys, (repo) => {
        const teacher = repo.findUser("user-teacher")!;
        const result = revokeBonus(repo, teacher, assessmentBonus.id, {
          expectedVersion: 1, reason: "與互動加分重複登記", idempotencyKey: "pg-bonus-revoke",
        });
        expect(result.bonus.status).toBe("revoked");
      });
    });

    state = await loadDatabaseState(sqlClient(database), keys);
    const revoked = state.bonusRecords.find((bonus) => bonus.id === assessmentBonus.id)!;
    expect(revoked).toMatchObject({
      status: "revoked", revokedBy: "user-teacher", revokeReason: "與互動加分重複登記", version: 2,
    });
    // 撤銷是推進狀態不是刪除：三筆歷史全在，其餘兩筆不受影響。
    expect(state.bonusRecords).toHaveLength(3);
    expect(state.bonusRecords.filter((bonus) => bonus.status === "active")).toHaveLength(2);
    expect(state.auditEvents.some((event) => event.action === "bonus.revoked" && event.targetId === assessmentBonus.id))
      .toBe(true);
  });

  it("rejects bonus rows that break the target and revocation pairing constraints", async () => {
    // target=assessment 卻沒有評量與尺度快照（bonus_records_target_assessment_check）。
    await expect(
      database.query(
        `INSERT INTO bonus_records
           (id, course_id, student_user_id, bonus_date, target, points_paper, points_system,
            reason, status, recorded_by, created_at, version)
         VALUES ('bonus-unpaired', $1, 'user-david', '2026-10-12', 'assessment', 1, 10,
                 '尺度快照缺失', 'active', 'user-ta', '2026-10-12T00:00:00Z', 1)`,
        [DEMO_COURSE_ID],
      ),
    ).rejects.toThrow(/bonus_records_target_assessment_check/);

    // status=revoked 卻沒有撤銷三欄（bonus_records_revocation_metadata_check）。
    await expect(
      database.query(
        `INSERT INTO bonus_records
           (id, course_id, student_user_id, bonus_date, target, points_paper, points_system,
            reason, status, recorded_by, created_at, version)
         VALUES ('bonus-half-revoked', $1, 'user-david', '2026-10-12', 'semester', 1, 1,
                 '撤銷欄位不完整', 'revoked', 'user-ta', '2026-10-12T00:00:00Z', 1)`,
        [DEMO_COURSE_ID],
      ),
    ).rejects.toThrow(/bonus_records_revocation_metadata_check/);
  });
});
