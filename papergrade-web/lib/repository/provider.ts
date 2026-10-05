import { Pool, type PoolClient } from "pg";
import { errors } from "@/lib/domain/errors";
import type { Repository } from "./repository";
import { getRepository as getMemoryRepository } from "./memory";
import type { SqlClient } from "./sql-types";
import { tokenProtectionKeysFromEnv } from "./token-protection";
import { withSqlSnapshotRepository } from "./postgres-snapshot";

export type RepositoryMode = "read" | "write";
export type RepositoryAdapter = "memory" | "postgres";

declare global {
  var __papergradePostgresPool: Pool | undefined;
}

export function configuredRepositoryAdapter(): RepositoryAdapter {
  const configured = process.env.PAPERGRADE_REPOSITORY?.trim().toLowerCase();
  if (!configured) return process.env.DATABASE_URL ? "postgres" : "memory";
  if (configured !== "memory" && configured !== "postgres") {
    throw errors.configuration("PAPERGRADE_REPOSITORY 只能是 memory 或 postgres。");
  }
  return configured;
}

export function assertRuntimeConfiguration(): RepositoryAdapter {
  const adapter = configuredRepositoryAdapter();
  if (adapter === "postgres") {
    if (!process.env.DATABASE_URL) throw errors.configuration("PostgreSQL 模式需要 DATABASE_URL。");
    tokenProtectionKeysFromEnv();
  }
  if (process.env.NODE_ENV === "production" && adapter === "memory" && process.env.PAPERGRADE_ALLOW_EPHEMERAL !== "1") {
    throw errors.configuration(
      "正式環境禁止使用 MemoryRepository；如為刻意的展示站，請明確設定 PAPERGRADE_ALLOW_EPHEMERAL=1。",
    );
  }
  return adapter;
}

export function getPostgresPool(): Pool {
  if (!globalThis.__papergradePostgresPool) {
    globalThis.__papergradePostgresPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PAPERGRADE_DB_POOL_SIZE ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: process.env.PAPERGRADE_DB_SSL === "require" ? { rejectUnauthorized: true } : undefined,
    });
  }
  return globalThis.__papergradePostgresPool;
}

function sqlClient(client: PoolClient): SqlClient {
  return {
    async query<T extends Record<string, unknown>>(statement: string, values: unknown[] = []) {
      const result = await client.query(statement, values);
      return { rows: result.rows as T[], rowCount: result.rowCount };
    },
  };
}

export async function withRepository<T>(
  mode: RepositoryMode,
  operation: (repository: Repository) => T | Promise<T>,
): Promise<T> {
  const adapter = assertRuntimeConfiguration();
  if (adapter === "memory") return operation(getMemoryRepository());

  const client = await getPostgresPool().connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET TRANSACTION ISOLATION LEVEL SERIALIZABLE ${mode === "read" ? "READ ONLY" : "READ WRITE"}`);
    if (mode === "write") {
      // Correctness-first baseline: serialize cross-table domain commits until the
      // write model is split into narrower aggregate-specific transactions.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["papergrade-domain-write-v1"]);
    }
    const result = await withSqlSnapshotRepository(
      sqlClient(client), mode, tokenProtectionKeysFromEnv(), operation,
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function closePostgresPool(): Promise<void> {
  if (!globalThis.__papergradePostgresPool) return;
  const current = globalThis.__papergradePostgresPool;
  globalThis.__papergradePostgresPool = undefined;
  await current.end();
}
