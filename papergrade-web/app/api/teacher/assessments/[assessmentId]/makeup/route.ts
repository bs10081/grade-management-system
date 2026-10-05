import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { createMakeupAssessment } from "@/lib/domain/academic-policy-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  title: z.string().trim().min(2).max(120),
  assessmentDate: z.iso.date(),
  scorePolicy: z.enum(["replace", "max", "latest"]),
});

export async function POST(request: NextRequest, context: { params: Promise<{ assessmentId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "makeup-create", 20, 40);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) throw errors.validation("必須提供有效的 Idempotency-Key header。");
    const input = schema.parse(await request.json());
    const { assessmentId } = await context.params;
    return ok(await withRepository("write", (repo) => createMakeupAssessment(
      repo, actor, assessmentId, { ...input, idempotencyKey },
    )), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
