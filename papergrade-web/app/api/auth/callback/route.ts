import { NextRequest, NextResponse } from "next/server";
import * as oidc from "openid-client";
import { apiError } from "@/lib/http";
import { applicationBaseUrl, configuredAuthenticationMode, cookieSecure, oidcConfiguration, requestOrigin } from "@/lib/auth/config";
import { openOidcFlow } from "@/lib/auth/flow-cookie";
import { createApplicationSession, resolveExternalIdentity } from "@/lib/auth/session-store";
import { APPLICATION_SESSION_COOKIE, OIDC_FLOW_COOKIE } from "@/lib/session";
import { errors } from "@/lib/domain/errors";

function clientIpPrefix(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (!forwarded) return null;
  if (forwarded.includes(":")) return forwarded.split(":").slice(0, 4).join(":");
  return forwarded.split(".").slice(0, 3).join(".");
}

export async function GET(request: NextRequest) {
  try {
    if (configuredAuthenticationMode() !== "oidc") throw errors.notFound("端點");
    const flow = openOidcFlow(request.cookies.get(OIDC_FLOW_COOKIE)?.value);
    const canonicalCallback = new URL(`/api/auth/callback${request.nextUrl.search}`, applicationBaseUrl());
    const tokens = await oidc.authorizationCodeGrant(
      await oidcConfiguration(),
      canonicalCallback,
      { pkceCodeVerifier: flow.codeVerifier, expectedState: flow.state, expectedNonce: flow.nonce },
    );
    const claims = tokens.claims();
    if (!claims?.sub || !claims.iss) throw errors.unauthenticated();
    const userId = await resolveExternalIdentity(String(claims.iss), String(claims.sub));
    if (!userId) {
      const denied = NextResponse.redirect(new URL("/auth/error?code=IDENTITY_NOT_LINKED", requestOrigin(request)));
      denied.cookies.delete(OIDC_FLOW_COOKIE);
      return denied;
    }
    const session = await createApplicationSession(userId, {
      userAgent: request.headers.get("user-agent"),
      ipPrefix: clientIpPrefix(request),
    });
    const response = NextResponse.redirect(new URL(flow.returnTo, requestOrigin(request)));
    response.cookies.set(APPLICATION_SESSION_COOKIE, session.token, {
      httpOnly: true,
      secure: cookieSecure(requestOrigin(request)),
      sameSite: "lax",
      path: "/",
      expires: session.expiresAt,
    });
    response.cookies.delete(OIDC_FLOW_COOKIE);
    return response;
  } catch (error) {
    return apiError(error);
  }
}

