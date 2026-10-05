import { createHash, createHmac, randomBytes } from "node:crypto";
import { errors } from "@/lib/domain/errors";
import { configuredRepositoryAdapter, getPostgresPool } from "@/lib/repository/provider";

export interface StoredSession {
  userId: string;
  expiresAt: Date;
}

interface MemorySession extends StoredSession {
  lastSeenAt: Date;
}

declare global {
  var __papergradeWebSessions: Map<string, MemorySession> | undefined;
}

function sessions(): Map<string, MemorySession> {
  if (!globalThis.__papergradeWebSessions) globalThis.__papergradeWebSessions = new Map();
  return globalThis.__papergradeWebSessions;
}

function sessionSecret(): Buffer {
  const value = process.env.PAPERGRADE_SESSION_SECRET;
  if (!value) throw errors.configuration("PAPERGRADE_SESSION_SECRET 尚未設定。");
  const decoded = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (decoded.length < 32) throw errors.configuration("PAPERGRADE_SESSION_SECRET 至少需要 32 bytes。");
  return decoded;
}

function sessionHash(token: string): string {
  return createHmac("sha256", sessionSecret()).update(token).digest("hex");
}

function optionalContextHash(value: string | null | undefined): string | null {
  return value ? createHash("sha256").update(value).digest("hex") : null;
}

export async function resolveExternalIdentity(issuer: string, subject: string): Promise<string | undefined> {
  if (configuredRepositoryAdapter() !== "postgres") return undefined;
  const result = await getPostgresPool().query<{ user_id: string }>(
    "SELECT user_id FROM external_identities WHERE issuer = $1 AND subject = $2",
    [issuer, subject],
  );
  return result.rows[0]?.user_id;
}

export async function createApplicationSession(
  userId: string,
  context: { userAgent?: string | null; ipPrefix?: string | null } = {},
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const hash = sessionHash(token);
  const hours = Math.min(Math.max(Number(process.env.PAPERGRADE_SESSION_HOURS ?? 8), 1), 24);
  const expiresAt = new Date(Date.now() + hours * 60 * 60_000);
  if (configuredRepositoryAdapter() === "memory") {
    sessions().set(hash, { userId, expiresAt, lastSeenAt: new Date() });
  } else {
    await getPostgresPool().query(
      `INSERT INTO web_sessions
        (token_hash, user_id, expires_at, user_agent_hash, ip_prefix_hash)
       VALUES ($1,$2,$3,$4,$5)`,
      [hash, userId, expiresAt.toISOString(), optionalContextHash(context.userAgent), optionalContextHash(context.ipPrefix)],
    );
  }
  return { token, expiresAt };
}

export async function findApplicationSession(token: string | undefined): Promise<StoredSession | undefined> {
  if (!token) return undefined;
  const hash = sessionHash(token);
  if (configuredRepositoryAdapter() === "memory") {
    const session = sessions().get(hash);
    if (!session) return undefined;
    if (session.expiresAt.getTime() <= Date.now()) {
      sessions().delete(hash);
      return undefined;
    }
    session.lastSeenAt = new Date();
    return { userId: session.userId, expiresAt: session.expiresAt };
  }
  const result = await getPostgresPool().query<{ user_id: string; expires_at: Date | string }>(
    `UPDATE web_sessions SET last_seen_at = now()
     WHERE token_hash = $1 AND expires_at > now()
     RETURNING user_id, expires_at`,
    [hash],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  return { userId: row.user_id, expiresAt: row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at) };
}

export async function revokeApplicationSession(token: string | undefined): Promise<void> {
  if (!token) return;
  const hash = sessionHash(token);
  if (configuredRepositoryAdapter() === "memory") sessions().delete(hash);
  else await getPostgresPool().query("DELETE FROM web_sessions WHERE token_hash = $1", [hash]);
}

