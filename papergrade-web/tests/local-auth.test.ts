import { readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateLocalUser,
  generateInitialPassword,
  hashPassword,
  listCredentialSubjects,
  setUsername,
  upsertCredential,
  verifyPassword,
  type CredentialExecutor,
} from "@/lib/auth/credentials";
import { assertAuthenticationConfiguration, configuredAuthenticationMode, isHostAllowed, normalizeHost } from "@/lib/auth/config";
import { requireRoles } from "@/lib/auth/page-guard";
import { extractScannedToken } from "@/lib/scan-token";

const MIGRATIONS = [
  "0001_papergrade_core.sql", "0002_oidc_sessions.sql", "0003_rate_limits.sql",
  "0004_paper_token_lifecycle.sql", "0005_discrepancy_reports.sql", "0006_grade_governance.sql",
  "0007_academic_policies.sql", "0008_category_weights_and_exports.sql", "0009_legacy_imports.sql",
  "0010_course_timezone.sql", "0011_assessment_code.sql", "0012_local_credentials.sql",
  "0013_template_lesson_date.sql",
];

function executor(db: PGlite): CredentialExecutor {
  return {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await db.query<T>(statement, values);
      // PGlite 的 SELECT 不報 affectedRows，寫入才報；兩邊都要還原成 pg Pool 的 rowCount 語意。
      const rows = result.rows ?? [];
      return { rows, rowCount: rows.length > 0 ? rows.length : (result.affectedRows ?? null) };
    },
  };
}

describe("local password credentials", () => {
  it("verifies the matching password and rejects a near-miss", async () => {
    const record = await hashPassword("papergrade-2026");
    expect(record.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(record.salt).toMatch(/^[0-9a-f]{32}$/);
    await expect(verifyPassword("papergrade-2026", record)).resolves.toBe(true);
    await expect(verifyPassword("papergrade-2026 ", record)).resolves.toBe(false);
    await expect(verifyPassword("papergrade-2027", record)).resolves.toBe(false);
  });

  it("salts each credential so identical passwords store different hashes", async () => {
    const [first, second] = await Promise.all([hashPassword("same-secret-pw"), hashPassword("same-secret-pw")]);
    expect(first.salt).not.toBe(second.salt);
    expect(first.hash).not.toBe(second.hash);
  });

  it("enforces the password policy before hashing", async () => {
    await expect(hashPassword("short123")).rejects.toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    expect(generateInitialPassword()).toHaveLength(12);
    expect(generateInitialPassword()).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/);
  });
});

describe("local credentials against PostgreSQL", () => {
  let database: PGlite;
  let db: CredentialExecutor;

  beforeEach(async () => {
    process.env.PAPERGRADE_REPOSITORY = "postgres";
    database = new PGlite();
    for (const file of MIGRATIONS) {
      await database.exec(await readFile(path.resolve(process.cwd(), "db/migrations", file), "utf8"));
    }
    await database.query(
      `INSERT INTO app_users (id, display_name, default_role, student_id) VALUES
        ('user-amy', '林安妤', 'student', '113213001'),
        ('user-ben', '陳柏宇', 'student', '113213002'),
        ('user-ta', '助教明哲', 'assistant', NULL),
        ('user-teacher', '簡老師', 'teacher', NULL)`,
    );
    db = executor(database);
  });

  afterEach(async () => {
    await database.close();
    delete process.env.PAPERGRADE_REPOSITORY;
  });

  it("authenticates a student by student id and reports the domain role", async () => {
    await upsertCredential("user-amy", "papergrade-2026", db);
    const user = await authenticateLocalUser("113213001", "papergrade-2026", db);
    expect(user).toEqual({ id: "user-amy", displayName: "林安妤", role: "student", studentId: "113213001" });
  });

  it("authenticates staff by username, case-insensitively and trimmed", async () => {
    await setUsername("user-ta", "TA-MingChe", db);
    await upsertCredential("user-ta", "scan-grades-01", db);
    const user = await authenticateLocalUser("  ta-mingche  ", "scan-grades-01", db);
    expect(user).toMatchObject({ id: "user-ta", role: "assistant" });
  });

  it("rejects a wrong password and an unknown account with the same code", async () => {
    await upsertCredential("user-amy", "papergrade-2026", db);
    await expect(authenticateLocalUser("113213001", "papergrade-2025", db))
      .rejects.toThrowError(expect.objectContaining({ code: "UNAUTHENTICATED" }));
    await expect(authenticateLocalUser("113213999", "papergrade-2026", db))
      .rejects.toThrowError(expect.objectContaining({ code: "UNAUTHENTICATED" }));
  });

  it("keeps accounts isolated: a student id never authenticates the staff credential", async () => {
    await setUsername("user-ta", "ta-mingche", db);
    await upsertCredential("user-ta", "scan-grades-01", db);
    await expect(authenticateLocalUser("113213001", "scan-grades-01", db))
      .rejects.toThrowError(expect.objectContaining({ code: "UNAUTHENTICATED" }));
  });

  it("overwrites the stored hash on reset so the old password stops working", async () => {
    await upsertCredential("user-amy", "papergrade-2026", db);
    await expect(authenticateLocalUser("113213001", "papergrade-2026", db)).resolves.toMatchObject({ id: "user-amy" });
    await upsertCredential("user-amy", "rotated-2026-pw", db);
    await expect(authenticateLocalUser("113213001", "papergrade-2026", db))
      .rejects.toThrowError(expect.objectContaining({ code: "UNAUTHENTICATED" }));
    await expect(authenticateLocalUser("113213001", "rotated-2026-pw", db)).resolves.toMatchObject({ id: "user-amy" });
  });

  it("reports which accounts still lack a credential", async () => {
    await upsertCredential("user-amy", "papergrade-2026", db);
    const subjects = await listCredentialSubjects(db);
    expect(subjects.filter((subject) => subject.hasCredential).map((subject) => subject.userId)).toEqual(["user-amy"]);
    expect(subjects.filter((subject) => !subject.hasCredential).map((subject) => subject.userId))
      .toEqual(["user-ta", "user-ben", "user-teacher"]);
  });

  it("refuses a duplicate username", async () => {
    await setUsername("user-ta", "ta-mingche", db);
    await expect(setUsername("user-teacher", "ta-mingche", db))
      .rejects.toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });

  it("rejects malformed usernames before touching the table", async () => {
    for (const bad of ["ab", "has space", "中文帳號"]) {
      await expect(setUsername("user-ta", bad, db)).rejects.toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    }
    const { rows } = await database.query<{ username: string | null }>("SELECT username FROM app_users WHERE id = 'user-ta'");
    expect(rows[0].username).toBeNull();
  });
});

describe("local authentication mode", () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
  });

  it("accepts local as an explicit mode", () => {
    process.env.PAPERGRADE_AUTH_MODE = "local";
    expect(configuredAuthenticationMode()).toBe("local");
  });

  it("requires PostgreSQL and a session secret, and no longer a base URL", () => {
    process.env.PAPERGRADE_AUTH_MODE = "local";
    process.env.PAPERGRADE_REPOSITORY = "memory";
    expect(() => assertAuthenticationConfiguration()).toThrowError(expect.objectContaining({ code: "CONFIGURATION_ERROR" }));
    process.env.PAPERGRADE_REPOSITORY = "postgres";
    delete process.env.PAPERGRADE_BASE_URL;
    delete process.env.PAPERGRADE_SESSION_SECRET;
    expect(() => assertAuthenticationConfiguration()).toThrowError(expect.objectContaining({ code: "CONFIGURATION_ERROR" }));
    process.env.PAPERGRADE_SESSION_SECRET = "a".repeat(64);
    expect(assertAuthenticationConfiguration()).toBe("local");
  });
});

describe("host allowlist for multi-host access", () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
  });

  it("allows loopback without any configuration", () => {
    delete process.env.PAPERGRADE_ALLOWED_HOSTS;
    expect(isHostAllowed("127.0.0.1:3200")).toBe(true);
    expect(isHostAllowed("localhost:3000")).toBe(true);
  });

  it("matches configured hosts regardless of port and case", () => {
    process.env.PAPERGRADE_ALLOWED_HOSTS = "100.66.38.77, Papergrade.Example.EDU, ta-server.";
    expect(isHostAllowed("100.66.38.77:3200")).toBe(true);
    expect(isHostAllowed("papergrade.example.edu")).toBe(true);
    expect(isHostAllowed("ta-server:3100")).toBe(true);
  });

  it("rejects hosts outside the allowlist, including suffix tricks", () => {
    process.env.PAPERGRADE_ALLOWED_HOSTS = "100.66.38.77,papergrade.example.edu";
    expect(isHostAllowed("evil.example")).toBe(false);
    expect(isHostAllowed("papergrade.example.edu.evil.example")).toBe(false);
    expect(isHostAllowed("127.0.0.1.evil.example")).toBe(false);
  });

  it("normalizes host headers before comparison", () => {
    expect(normalizeHost("  PaperGrade.Example.EDU. ")).toBe("papergrade.example.edu");
    expect(normalizeHost("[::1]:3200")).toBe("[::1]:3200");
  });
});

describe("page guard", () => {
  const savedMode = process.env.PAPERGRADE_AUTH_MODE;

  afterEach(() => {
    process.env.PAPERGRADE_AUTH_MODE = savedMode;
  });

  it("stays out of the way in demo mode so the isolated demo site keeps its identity switcher", async () => {
    process.env.PAPERGRADE_AUTH_MODE = "demo";
    await expect(requireRoles(["teacher"], "/audit")).resolves.toBeUndefined();
  });
});

describe("student QR scan payload", () => {
  it("reduces every printed payload shape to the bare token", () => {
    expect(extractScannedToken("PGD:Q5X9CV2JRLW")).toBe("Q5X9CV2JRLW");
    expect(extractScannedToken("Q5X9CV2JRLW")).toBe("Q5X9CV2JRLW");
    expect(extractScannedToken("q5x9cv2jrlw")).toBe("Q5X9CV2JRLW");
    expect(extractScannedToken("https://papergrade.example.edu/p/Q5X9CV2JRLW")).toBe("Q5X9CV2JRLW");
    expect(extractScannedToken("/p/Q5X9CV2JRLW")).toBe("Q5X9CV2JRLW");
    expect(extractScannedToken("Q5X-9CV-2J-RLW")).toBe("Q5X9CV2JRLW");
  });

  it("returns empty for anything that is not a paper token", () => {
    expect(extractScannedToken("PGSCORE:8")).toBe("");
    expect(extractScannedToken("")).toBe("");
    expect(extractScannedToken("https://evil.example/other")).toBe("");
  });
});
