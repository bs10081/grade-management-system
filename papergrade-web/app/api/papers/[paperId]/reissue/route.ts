import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { errors } from "@/lib/domain/errors";
import { reissuePaper } from "@/lib/domain/paper-lifecycle-service";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(240),
});

export async function POST(request: NextRequest, context: { params: Promise<{ paperId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "paper-reissue", 20, 40);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) throw errors.validation("必須提供有效的 Idempotency-Key header。");
    const input = schema.parse(await request.json());
    const { paperId } = await context.params;
    return ok(await withRepository("write", (repo) => reissuePaper(
      repo, actor, paperId, input.expectedVersion, input.reason, idempotencyKey,
    )), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

