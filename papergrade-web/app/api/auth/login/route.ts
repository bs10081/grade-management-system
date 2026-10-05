import { NextRequest, NextResponse } from "next/server";
import * as oidc from "openid-client";
import { apiError } from "@/lib/http";
import {
  applicationBaseUrl,
  configuredAuthenticationMode,
  oidcConfiguration,
  oidcRedirectUri,
  safeReturnPath,
} from "@/lib/auth/config";
import { sealOidcFlow } from "@/lib/auth/flow-cookie";
import { OIDC_FLOW_COOKIE } from "@/lib/session";
import { errors } from "@/lib/domain/errors";
import { enforceRateLimit, requestNetworkIdentity } from "@/lib/auth/rate-limit";

export async function GET(request: NextRequest) {
  try {
    if (configuredAuthenticationMode() !== "oidc") throw errors.notFound("端點");
    await enforceRateLimit({
      scope: "oidc-login", identity: requestNetworkIdentity(request), limit: 10, windowSeconds: 60,
    });
    const configuration = await oidcConfiguration();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const returnTo = safeReturnPath(request.nextUrl.searchParams.get("returnTo"));
    const authorizationUrl = oidc.buildAuthorizationUrl(configuration, {
      redirect_uri: oidcRedirectUri(),
      scope: process.env.PAPERGRADE_OIDC_SCOPE ?? "openid profile email",
      response_type: "code",
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      state,
      nonce,
    });
    const response = NextResponse.redirect(authorizationUrl);
    response.cookies.set(OIDC_FLOW_COOKIE, sealOidcFlow({
      state, nonce, codeVerifier, returnTo, createdAt: Date.now(),
    }), {
      httpOnly: true,
      secure: applicationBaseUrl().protocol === "https:",
      sameSite: "lax",
      path: "/api/auth/callback",
      maxAge: 5 * 60,
    });
    return response;
  } catch (error) {
    return apiError(error);
  }
}
