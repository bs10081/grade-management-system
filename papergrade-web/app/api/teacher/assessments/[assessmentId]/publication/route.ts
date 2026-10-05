import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { publicationPreview, setAssessmentPublication } from "@/lib/domain/academic-policy-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  publish: z.boolean(),
  expectedVersion: z.number().int().positive(),
  previewChecksum: z.string().regex(/^[0-9a-f]{64}$/),
  reason: z.string().trim().min(3).max(240),
});

export async function GET(request: NextRequest, context: { params: Promise<{ assessmentId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "publication-preview", 120, 240);
    const { assessmentId } = await context.params;
    return ok(await withRepository("read", (repo) => publicationPreview(repo, actor, assessmentId)));
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ assessmentId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "publication-write", 30, 60);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) throw errors.validation("必須提供有效的 Idempotency-Key header。");
    const input = schema.parse(await request.json());
    const { assessmentId } = await context.params;
    return ok(await withRepository("write", (repo) => setAssessmentPublication(
      repo, actor, assessmentId, { ...input, idempotencyKey },
    )));
  } catch (error) {
    return apiError(error);
  }
}
