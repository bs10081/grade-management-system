import { Pool } from "pg";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const tables = ["app_users", "courses", "course_memberships", "assessments", "paper_instances", "grades", "course_templates", "audit_events", "scan_events", "idempotency_records", "external_identities", "web_sessions", "rate_limit_windows", "discrepancy_reports", "grade_change_requests", "attendance_records"];
    for (const table of tables) {
      const result = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM ${table}`);
      console.log(`${table}: ${result.rows[0].count}`);
    }
    const unsafe = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM paper_instances
       WHERE token_lookup_hash !~ '^[0-9a-f]{64}$'
          OR token_ciphertext = '' OR token_iv = '' OR token_auth_tag = ''`,
    );
    if (unsafe.rows[0].count !== "0") throw new Error("Invalid protected paper token rows detected");
    console.log("database verification passed");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
