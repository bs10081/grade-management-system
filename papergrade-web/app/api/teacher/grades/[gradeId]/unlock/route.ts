import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { unlockGrade } from "@/lib/domain/grade-governance-service";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(240),
});

export async function POST(request: NextRequest, context: { params: Promise<{ gradeId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-unlock", 30, 60);
    const input = schema.parse(await request.json());
    const { gradeId } = await context.params;
    return ok(await withRepository("write", (repo) => unlockGrade(
      repo, actor, gradeId, input.expectedVersion, input.reason,
    )));
  } catch (error) {
    return apiError(error);
  }
}
