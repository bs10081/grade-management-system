import { apiError, ok } from "@/lib/http";
import { configuredAuthenticationMode } from "@/lib/auth/config";
import { getCurrentUser } from "@/lib/session";

export async function GET() {
  try {
    const user = await getCurrentUser();
    return ok({
      mode: configuredAuthenticationMode(),
      current: user ? { id: user.id, displayName: user.displayName, role: user.role } : null,
      loginUrl: "/api/auth/login",
      logoutUrl: "/api/auth/logout",
    });
  } catch (error) {
    return apiError(error);
  }
}

