import { Pool } from "pg";
import { makeSeedState } from "@/lib/repository/seed";
import { seedDatabase } from "@/lib/repository/postgres-snapshot";
import { tokenProtectionKeysFromEnv } from "@/lib/repository/token-protection";
import type { SqlClient } from "@/lib/repository/sql-types";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (process.env.PAPERGRADE_ALLOW_DEMO_SEED !== "1") {
    throw new Error("Refusing to load demo identities without PAPERGRADE_ALLOW_DEMO_SEED=1");
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  const sqlClient: SqlClient = {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await client.query(statement, values);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
  try {
    await client.query("BEGIN");
    await seedDatabase(sqlClient, makeSeedState(), tokenProtectionKeysFromEnv());
    await client.query("COMMIT");
    console.log("PaperGrade demo seed is present.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

