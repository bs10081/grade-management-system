import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError, ok } from "@/lib/http";
import { demoSessionOptions, getCurrentUser, isKnownDemoSession, SESSION_COOKIE } from "@/lib/session";
import { assertAuthenticationConfiguration, configuredAuthenticationMode } from "@/lib/auth/config";
import { errors } from "@/lib/domain/errors";

function requireDemoAuthentication() {
  assertAuthenticationConfiguration();
  if (configuredAuthenticationMode() !== "demo") throw errors.notFound("端點");
}

const inputSchema = z.object({ sessionId: z.string().nullable() });

export async function GET() {
  try {
    requireDemoAuthentication();
    const user = await getCurrentUser();
    return ok({
      current: user ? { id: user.id, displayName: user.displayName, role: user.role } : null,
      options: (await demoSessionOptions()).map(({ sessionId, displayName, role }) => ({ sessionId, displayName, role })),
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    requireDemoAuthentication();
    const { sessionId } = inputSchema.parse(await request.json());
    if (sessionId !== null && !isKnownDemoSession(sessionId)) {
      return NextResponse.json(
        { error: { code: "INVALID_SESSION", message: "未知的 demo session。", details: {} } },
        { status: 400 },
      );
    }
    const response = ok({ switched: true });
    if (sessionId === null) response.cookies.delete(SESSION_COOKIE);
    else response.cookies.set(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: "strict",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 60 * 5,
    });
    return response;
  } catch (error) {
    return apiError(error);
  }
}
