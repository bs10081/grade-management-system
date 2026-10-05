import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/http";
import { applicationBaseUrl, configuredAuthenticationMode } from "@/lib/auth/config";
import { revokeApplicationSession } from "@/lib/auth/session-store";
import { APPLICATION_SESSION_COOKIE } from "@/lib/session";
import { errors } from "@/lib/domain/errors";

export async function POST(request: NextRequest) {
  try {
    if (configuredAuthenticationMode() !== "oidc") throw errors.notFound("端點");
    if (request.headers.get("origin") !== applicationBaseUrl().origin) throw errors.forbidden();
    await revokeApplicationSession(request.cookies.get(APPLICATION_SESSION_COOKIE)?.value);
    const response = NextResponse.redirect(applicationBaseUrl(), 303);
    response.cookies.delete(APPLICATION_SESSION_COOKIE);
    return response;
  } catch (error) {
    return apiError(error);
  }
}

