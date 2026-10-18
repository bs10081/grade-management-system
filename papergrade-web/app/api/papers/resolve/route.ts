import { NextRequest } from "next/server";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { resolvePaper } from "@/lib/domain/paper-service";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    // Staff batch-scan whole classes; the shared network budget must not
    // bottleneck a single operator. Keep student lookups at the existing cap.
    const userLimit = actor.role === "student" ? 60 : 120;
    await enforceUserAndNetworkRateLimit(request, actor.id, "paper-resolve", userLimit, 240);
    const token = request.nextUrl.searchParams.get("token") ?? "";
    return privateNoStore(ok(await withRepository("write", (repo) => resolvePaper(repo, actor, token))));
  } catch (error) {
    return privateNoStore(apiError(error));
  }
}
