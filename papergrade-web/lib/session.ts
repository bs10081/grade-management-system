import { cookies } from "next/headers";
import type { Repository } from "@/lib/repository/repository";
import type { User } from "@/lib/domain/types";
import { getRepository } from "@/lib/repository/memory";
import { withRepository } from "@/lib/repository/provider";
import { assertAuthenticationConfiguration, configuredAuthenticationMode } from "@/lib/auth/config";
import { findApplicationSession } from "@/lib/auth/session-store";

export const SESSION_COOKIE = "papergrade_demo_session";
export const APPLICATION_SESSION_COOKIE = "papergrade_session";
export const OIDC_FLOW_COOKIE = "papergrade_oidc_flow";

const DEMO_SESSIONS: Record<string, string> = {
  "ssn_7Kq2vH9mP4xT": "user-amy",
  "ssn_3Nc8wR5jL7yD": "user-ben",
  "ssn_9Vz4bM2tQ6kF": "user-ta",
  "ssn_5Xa7pC3rW8nJ": "user-teacher",
};

export function demoSessionOptionsForRepository(repo: Repository = getRepository()) {
  // 只列這個 repo 裡真的存在的 demo 身份：正式／副本 DB 沒有 memory seed 的
  // user-amy／user-ben，硬 `findUser(...)!` 會讓整個切換器 500。
  return Object.entries(DEMO_SESSIONS).flatMap(([sessionId, userId]) => {
    const user = repo.findUser(userId);
    return user ? [{ sessionId, userId, displayName: user.displayName, role: user.role }] : [];
  });
}

export async function demoSessionOptions() {
  return withRepository("read", (repo) => demoSessionOptionsForRepository(repo));
}

export function userForSessionId(sessionId: string | undefined, repo: Repository = getRepository()): User | undefined {
  if (!sessionId) return undefined;
  const userId = DEMO_SESSIONS[sessionId];
  return userId ? repo.findUser(userId) : undefined;
}

export async function getCurrentUser(repo?: Repository): Promise<User | undefined> {
  const cookieStore = await cookies();
  assertAuthenticationConfiguration();
  if (configuredAuthenticationMode() === "demo") {
    const sessionId = cookieStore.get(SESSION_COOKIE)?.value;
    if (repo) return userForSessionId(sessionId, repo);
    return withRepository("read", (activeRepository) => userForSessionId(sessionId, activeRepository));
  }
  const session = await findApplicationSession(cookieStore.get(APPLICATION_SESSION_COOKIE)?.value);
  if (!session) return undefined;
  if (repo) return repo.findUser(session.userId);
  return withRepository("read", (activeRepository) => activeRepository.findUser(session.userId));
}

export function isKnownDemoSession(sessionId: string): boolean {
  return sessionId in DEMO_SESSIONS;
}
