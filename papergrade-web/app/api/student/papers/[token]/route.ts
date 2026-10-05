import { apiError, ok, privateNoStore } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { resolvePaper } from "@/lib/domain/paper-service";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { NextRequest } from "next/server";

export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "student-paper-resolve", 60, 10);
    const { token } = await context.params;
    return privateNoStore(ok(await withRepository("write", (repo) => resolvePaper(repo, actor, token))));
  } catch (error) {
    return privateNoStore(apiError(error));
  }
}
