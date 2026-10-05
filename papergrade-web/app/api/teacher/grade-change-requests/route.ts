import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { listGradeChangeRequests } from "@/lib/domain/grade-governance-service";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";
import { getCurrentUser } from "@/lib/session";

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-change-list", 120, 240);
    const courseId = request.nextUrl.searchParams.get("courseId") ?? DEMO_COURSE_ID;
    return ok(await withRepository("read", (repo) => listGradeChangeRequests(repo, actor, courseId)));
  } catch (error) {
    return apiError(error);
  }
}
