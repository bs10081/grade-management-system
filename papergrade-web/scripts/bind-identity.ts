import { Pool } from "pg";

async function main() {
  const [userId, subject] = process.argv.slice(2);
  const issuer = process.env.PAPERGRADE_OIDC_ISSUER?.trim();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (!issuer) throw new Error("PAPERGRADE_OIDC_ISSUER is required");
  if (!userId || !subject) throw new Error("Usage: npm run auth:bind -- <papergrade-user-id> <oidc-subject>");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const user = await pool.query<{ id: string; display_name: string }>(
      "SELECT id, display_name FROM app_users WHERE id = $1", [userId],
    );
    if (!user.rowCount) throw new Error(`Unknown PaperGrade user: ${userId}`);
    await pool.query(
      `INSERT INTO external_identities (issuer, subject, user_id) VALUES ($1,$2,$3)
       ON CONFLICT (issuer, subject) DO UPDATE SET user_id = EXCLUDED.user_id`,
      [issuer, subject, userId],
    );
    console.log(`bound ${issuer} / ${subject} -> ${user.rows[0].display_name} (${userId})`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
