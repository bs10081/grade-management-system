import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { errors } from "@/lib/domain/errors";
import { configuredRepositoryAdapter, getPostgresPool } from "@/lib/repository/provider";

interface Counter {
  count: number;
  expiresAt: number;
}

declare global {
  var __papergradeRateLimits: Map<string, Counter> | undefined;
}

function counters(): Map<string, Counter> {
  if (!globalThis.__papergradeRateLimits) globalThis.__papergradeRateLimits = new Map();
  return globalThis.__papergradeRateLimits;
}

function bucketHash(scope: string, identity: string): string {
  return createHash("sha256").update(`papergrade-rate-v1\0${scope}\0${identity}`).digest("hex");
}

export function requestNetworkIdentity(request: NextRequest): string {
  if (process.env.PAPERGRADE_TRUST_PROXY === "1") {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) {
      if (forwarded.includes(":")) return `v6:${forwarded.split(":").slice(0, 4).join(":")}`;
      return `v4:${forwarded.split(".").slice(0, 3).join(".")}`;
    }
  }
  return "direct:shared";
}

export async function enforceRateLimit(input: {
  scope: string;
  identity: string;
  limit: number;
  windowSeconds: number;
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  const windowMs = input.windowSeconds * 1000;
  const startMs = Math.floor(now.getTime() / windowMs) * windowMs;
  const retryAfter = Math.max(1, Math.ceil((startMs + windowMs - now.getTime()) / 1000));
  const hash = bucketHash(input.scope, input.identity);

  if (configuredRepositoryAdapter() === "memory") {
    const key = `${hash}:${startMs}`;
    const current = counters().get(key);
    const count = (current?.count ?? 0) + 1;
    counters().set(key, { count, expiresAt: startMs + windowMs * 2 });
    if (counters().size > 2_000) {
      for (const [candidate, value] of counters()) if (value.expiresAt <= now.getTime()) counters().delete(candidate);
    }
    if (count > input.limit) throw errors.rateLimited(retryAfter);
    return;
  }

  const result = await getPostgresPool().query<{ request_count: number }>(
    `INSERT INTO rate_limit_windows (bucket_hash, window_start, request_count, expires_at)
     VALUES ($1,$2,1,$3)
     ON CONFLICT (bucket_hash, window_start)
     DO UPDATE SET request_count = rate_limit_windows.request_count + 1
     RETURNING request_count`,
    [hash, new Date(startMs).toISOString(), new Date(startMs + windowMs * 2).toISOString()],
  );
  if (Number(result.rows[0].request_count) > input.limit) throw errors.rateLimited(retryAfter);
}

export async function enforceUserAndNetworkRateLimit(
  request: NextRequest,
  userId: string,
  scope: string,
  userLimit: number,
  networkLimit: number,
  windowSeconds = 60,
): Promise<void> {
  await enforceRateLimit({ scope: `${scope}:user`, identity: userId, limit: userLimit, windowSeconds });
  await enforceRateLimit({
    scope: `${scope}:network`, identity: requestNetworkIdentity(request), limit: networkLimit, windowSeconds,
  });
}

