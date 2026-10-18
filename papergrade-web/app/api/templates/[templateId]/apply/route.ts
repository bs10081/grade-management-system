import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, ok } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { applyTemplate } from "@/lib/domain/template-service";
import { errors } from "@/lib/domain/errors";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";

const schema = z.object({
  expectedVersion: z.number().int().positive(),
  title: z.string().trim().min(2).max(100).optional(),
});

export async function POST(request: NextRequest, context: { params: Promise<{ templateId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "template-apply", 20, 40);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = schema.parse(await request.json());
    const { templateId } = await context.params;
    return ok(await withRepository("write", (repo) => applyTemplate(repo, actor, templateId, input.expectedVersion, idempotencyKey, input.title)), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
