import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { revokeAttendance } from "@/lib/domain/attendance-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  reason: z.string().trim().min(3).max(240),
});

/** 撤銷一筆出缺勤事件：保留歷史（revoked），該日回到未判定。 */
export async function POST(request: NextRequest, context: { params: Promise<{ recordId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "attendance-revoke", 60, 120);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = schema.parse(await request.json());
    const { recordId } = await context.params;
    return ok(await withRepository("write", (repo) => revokeAttendance(
      repo, actor, recordId, { reason: input.reason, idempotencyKey },
    )));
  } catch (error) {
    return apiError(error);
  }
}
