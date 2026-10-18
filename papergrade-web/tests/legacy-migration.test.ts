import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { loadPlan, prepareState, verifyStudentTotals } from "@/scripts/import-legacy-plan";
import { loadDatabaseState, seedDatabase } from "@/lib/repository/postgres-snapshot";
import type { SqlClient } from "@/lib/repository/sql-types";
import type { TokenProtectionKeys } from "@/lib/repository/token-protection";

const keys: TokenProtectionKeys = {
  encryptionKey: Buffer.alloc(32, 41),
  lookupKey: Buffer.alloc(32, 73),
};
const temporaryDirectories: string[] = [];

function sqlClient(queryable: Pick<PGlite | Transaction, "query">): SqlClient {
  return {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await queryable.query<T>(statement, values);
      return { rows: result.rows, affectedRows: result.affectedRows };
    },
  };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

// 這條 spec 以真實的 git-ignore PII 庫 data/grades.db 為資料源（studentCount 53
// 就是該庫現況的核對值）。CI 的乾淨 checkout 沒有這個檔——跳過而非失敗：
// 它驗證的是「真實舊庫能完整搬進 Postgres」，用假造 fixture 就失去意義。
const liveLegacyDatabase = path.resolve(process.cwd(), "../data/grades.db");

describe.skipIf(!existsSync(liveLegacyDatabase))("legacy SQLite migration", () => {
  it("exports the real database read-only, imports every mapped row, and preserves all 53 totals", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "papergrade-migration-"));
    temporaryDirectories.push(directory);
    const planFile = path.join(directory, "plan.json");
    const reportFile = path.join(directory, "report.json");
    execFileSync("python3", [
      path.resolve(process.cwd(), "scripts/export-legacy-sqlite.py"),
      "--source", path.resolve(process.cwd(), "../data/grades.db"),
      "--output", planFile, "--report", reportFile, "--strict", "--class", "1",
    ]);
    const { payload } = await loadPlan(planFile);
    const state = prepareState(payload);
    verifyStudentTotals(state, payload);
    expect(payload.reconciliation).toMatchObject({ studentCount: 53, mismatchCount: 0, allTotalsMatch: true });
    expect(payload.expectedTargetCounts).toMatchObject({
      users: 54, courses: 1, groups: 10, groupMembers: 53, assessments: 12,
      grades: 599, attendanceRecords: 18, interactionRecords: 267, papers: 636,
    });

    const database = new PGlite();
    // 與 scripts/migrate.ts 相同：直接讀目錄，新增 migration 不會讓測試清單過時。
    const migrationFiles = (await readdir(path.resolve(process.cwd(), "db/migrations")))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of migrationFiles) {
      await database.exec(await readFile(path.resolve(process.cwd(), "db/migrations", file), "utf8"));
    }
    await database.transaction(async (transaction) => {
      await seedDatabase(sqlClient(transaction), state, keys);
    });
    const loaded = await loadDatabaseState(sqlClient(database), keys);
    verifyStudentTotals(loaded, payload);
    expect(loaded.users).toHaveLength(54);
    expect(loaded.groups).toHaveLength(10);
    expect(loaded.groupMembers).toHaveLength(53);
    expect(loaded.assessments).toHaveLength(12);
    expect(loaded.grades).toHaveLength(599);
    expect(loaded.papers).toHaveLength(636);
    expect(loaded.auditEvents).toHaveLength(200);
    const storedTokens = await database.query<{ token_ciphertext: string; token_lookup_hash: string }>(
      "SELECT token_ciphertext, token_lookup_hash FROM paper_instances LIMIT 1",
    );
    expect(JSON.stringify(storedTokens.rows[0])).not.toContain(loaded.papers[0].token);
    expect(storedTokens.rows[0].token_lookup_hash).toMatch(/^[0-9a-f]{64}$/);
  }, 30_000);

  it("rejects a tampered migration envelope before any database write", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "papergrade-migration-"));
    temporaryDirectories.push(directory);
    const planFile = path.join(directory, "plan.json");
    const reportFile = path.join(directory, "report.json");
    execFileSync("python3", [
      path.resolve(process.cwd(), "scripts/export-legacy-sqlite.py"),
      "--source", path.resolve(process.cwd(), "../data/grades.db"),
      "--output", planFile, "--report", reportFile, "--strict",
    ]);
    const envelope = JSON.parse(await readFile(planFile, "utf8"));
    envelope.payload = envelope.payload.replace("管理學", "被竄改課程");
    await writeFile(planFile, JSON.stringify(envelope), "utf8");
    await expect(loadPlan(planFile)).rejects.toThrow("checksum 不一致");
  });
});
