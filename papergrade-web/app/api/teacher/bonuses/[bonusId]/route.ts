import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { revokeBonus } from "@/lib/domain/bonus-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(3).max(240),
});

/** 撤銷加分：保留歷史、版本樂觀鎖、必須給原因。 */
export async function POST(request: NextRequest, context: { params: Promise<{ bonusId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "bonus-revoke", 60, 120);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = schema.parse(await request.json());
    const { bonusId } = await context.params;
    return ok(await withRepository("write", (repo) => revokeBonus(
      repo, actor, bonusId, { ...input, idempotencyKey },
    )));
  } catch (error) {
    return apiError(error);
  }
}
