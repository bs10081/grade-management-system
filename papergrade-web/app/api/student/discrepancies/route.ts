import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { createDiscrepancyReport } from "@/lib/domain/discrepancy-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  token: z.string().min(1),
  physicalScore: z.number().finite().nonnegative(),
  note: z.string().trim().max(240).default(""),
});

export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "student-discrepancy", 10, 20);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) throw errors.validation("必須提供有效的 Idempotency-Key header。");
    const input = schema.parse(await request.json());
    return privateNoStore(ok(await withRepository("write", (repo) => createDiscrepancyReport(
      repo, actor, input.token, input.physicalScore, input.note, idempotencyKey,
    )), { status: 201 }));
  } catch (error) {
    return privateNoStore(apiError(error));
  }
}
