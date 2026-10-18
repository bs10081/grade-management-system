import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/http";
import { assertAuthenticationConfiguration, requestOrigin } from "@/lib/auth/config";
import { revokeApplicationSession } from "@/lib/auth/session-store";
import { APPLICATION_SESSION_COOKIE } from "@/lib/session";
import { errors } from "@/lib/domain/errors";

export async function POST(request: NextRequest) {
  try {
    if (assertAuthenticationConfiguration() === "demo") throw errors.notFound("端點");
    // CSRF 邊界：Origin 必須是這次請求自己的 origin（任何授權 host 都可以）。
    const origin = requestOrigin(request);
    const originHeader = request.headers.get("origin");
    if (originHeader && originHeader !== origin.origin) throw errors.forbidden();
    await revokeApplicationSession(request.cookies.get(APPLICATION_SESSION_COOKIE)?.value);
    const response = NextResponse.redirect(new URL("/", origin), 303);
    response.cookies.delete(APPLICATION_SESSION_COOKIE);
    return response;
  } catch (error) {
    return apiError(error);
  }
}

