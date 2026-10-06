import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { assertAuthenticationConfiguration, cookieSecure, requestOrigin, safeReturnPath } from "@/lib/auth/config";
import { authenticateLocalUser, normalizeIdentifier } from "@/lib/auth/credentials";
import { createApplicationSession } from "@/lib/auth/session-store";
import { enforceRateLimit, requestNetworkIdentity } from "@/lib/auth/rate-limit";
import { errors } from "@/lib/domain/errors";
import { APPLICATION_SESSION_COOKIE } from "@/lib/session";

const inputSchema = z.object({
  identifier: z.string().min(1).max(64),
  password: z.string().min(1).max(128),
  returnTo: z.string().max(200).optional(),
});

/**
 * 帳號密碼登入端點（`PAPERGRADE_AUTH_MODE=local`）。
 *
 * - 只接受同 origin 的 POST：瀏覽器對表單與 fetch 的 POST 都會帶 Origin，
 *   因此「有 Origin 就必須等於這次請求自己的 origin」，跨站一律 403；
 *   沒有 Origin 的請求（curl／伺服器端維運）照樣可用。
 * - 雙重限流：單一帳號 5 次／分鐘（擋字典攻擊），網路位址 120 次／分鐘（擋洪水）。
 *   `PAPERGRADE_TRUST_PROXY=0` 時所有請求共用同一個網路身分，所以網路限必須比
 *   帳號限寬，否則整班學生上課前一起登入就會被自己擋死。
 * - 加上「帳號不存在也跑一次同成本 scrypt」，讓字典攻擊同時受速率與時間限制。
 */
export async function POST(request: NextRequest) {
  try {
    // demo／oidc 模式不開放密碼登入，避免 OIDC 部署還留著一條 scrypt 後門。
    if (assertAuthenticationConfiguration() !== "local") throw errors.notFound("端點");
    const origin = requestOrigin(request);
    const originHeader = request.headers.get("origin");
    if (originHeader && originHeader !== origin.origin) throw errors.forbidden();

    const identity = requestNetworkIdentity(request);
    const payload = inputSchema.parse(await request.json());
    const identifier = normalizeIdentifier(payload.identifier);

    await enforceRateLimit({ scope: "local-login:network", identity, limit: 120, windowSeconds: 60 });
    await enforceRateLimit({ scope: "local-login:account", identity: identifier, limit: 5, windowSeconds: 60 });

    const user = await authenticateLocalUser(identifier, payload.password);
    const session = await createApplicationSession(user.id, {
      userAgent: request.headers.get("user-agent"),
      ipPrefix: identity === "direct:shared" ? null : identity,
    });

    const response = privateNoStore(ok({
      redirect: safeReturnPath(payload.returnTo),
      displayName: user.displayName,
      role: user.role,
    }));
    response.cookies.set(APPLICATION_SESSION_COOKIE, session.token, {
      httpOnly: true,
      secure: cookieSecure(origin),
      sameSite: "lax",
      path: "/",
      expires: session.expiresAt,
    });
    return response;
  } catch (error) {
    return privateNoStore(apiError(error));
  }
}

export const dynamic = "force-dynamic";
