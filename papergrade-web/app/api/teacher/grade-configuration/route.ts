import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import {
  getCourseGradeConfiguration,
  updateCourseCategoryWeights,
} from "@/lib/domain/course-grade-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";
import { getCurrentUser } from "@/lib/session";

const updateSchema = z.object({
  courseId: z.string().min(1),
  weights: z.array(z.object({
    category: z.enum(["interaction", "worksheet", "assignment", "midterm", "final", "workshop"]),
    weight: z.number().finite().min(0).max(100),
    expectedVersion: z.number().int().nonnegative(),
  })).min(1).max(6),
  reason: z.string().trim().min(3).max(240),
});

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-configuration-read", 120, 240);
    const courseId = request.nextUrl.searchParams.get("courseId") ?? DEMO_COURSE_ID;
    return ok(await withRepository("read", (repo) =>
      getCourseGradeConfiguration(repo, actor, courseId)));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-configuration-write", 30, 60);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = updateSchema.parse(await request.json());
    return ok(await withRepository("write", (repo) => updateCourseCategoryWeights(
      repo, actor, input.courseId, { ...input, idempotencyKey },
    )));
  } catch (error) {
    return apiError(error);
  }
}
