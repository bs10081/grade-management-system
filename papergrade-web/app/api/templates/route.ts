import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, ok } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { createTemplate, listTemplates } from "@/lib/domain/template-service";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";
import { errors } from "@/lib/domain/errors";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";

const schema = z.object({
  courseId: z.string().min(1).default(DEMO_COURSE_ID),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(240),
  assessmentTitle: z.string().trim().min(2).max(100),
  category: z.string().trim().min(2).max(40),
  maxScore: z.number().positive().max(1000),
  paperMaxScore: z.number().positive().max(1000).optional(),
  weight: z.number().nonnegative().max(100),
  riskThreshold: z.number().nonnegative().max(1000),
  lessonDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "上課日期格式應為 YYYY-MM-DD。").optional(),
});

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "template-list", 120, 240);
    const courseId = request.nextUrl.searchParams.get("courseId") ?? DEMO_COURSE_ID;
    return ok(await withRepository("read", (repo) => listTemplates(repo, actor, courseId)));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "template-create", 30, 60);
    const { courseId, ...input } = schema.parse(await request.json());
    if (input.riskThreshold > input.maxScore) {
      throw errors.validation("預警分數不可高於滿分。", { maxScore: input.maxScore });
    }
    if (input.paperMaxScore != null && input.paperMaxScore > input.maxScore) {
      throw errors.validation("紙本滿分不可高於系統滿分。", { maxScore: input.maxScore, paperMaxScore: input.paperMaxScore });
    }
    return ok(await withRepository("write", (repo) => createTemplate(repo, actor, courseId, input)), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
