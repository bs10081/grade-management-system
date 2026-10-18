import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { reviewGradeChangeRequest } from "@/lib/domain/grade-governance-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reviewNote: z.string().trim().min(3).max(240),
});

export async function PATCH(request: NextRequest, context: { params: Promise<{ requestId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-change-review", 60, 120);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = schema.parse(await request.json());
    const { requestId } = await context.params;
    return ok(await withRepository("write", (repo) => reviewGradeChangeRequest(
      repo, actor, requestId, input.decision, input.reviewNote, idempotencyKey,
    )));
  } catch (error) {
    return apiError(error);
  }
}
