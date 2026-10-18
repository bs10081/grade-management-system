import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { getCourseGovernance, updateCourseGovernance } from "@/lib/domain/grade-governance-service";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  courseId: z.string().min(1),
  expectedVersion: z.number().int().positive(),
  gradeLockOnSave: z.boolean(),
  gradeChangeApprovalThreshold: z.number().finite().nonnegative().nullable(),
  isLocked: z.boolean(),
  reason: z.string().trim().min(3).max(240),
});

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-governance-read", 120, 240);
    const courseId = request.nextUrl.searchParams.get("courseId") ?? DEMO_COURSE_ID;
    return ok(await withRepository("read", (repo) => getCourseGovernance(repo, actor, courseId)));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-governance-write", 30, 60);
    const input = schema.parse(await request.json());
    return ok(await withRepository("write", (repo) => updateCourseGovernance(
      repo, actor, input.courseId, input,
    )));
  } catch (error) {
    return apiError(error);
  }
}
