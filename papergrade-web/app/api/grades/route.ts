import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, ok } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { recordGrade } from "@/lib/domain/grade-service";
import { errors } from "@/lib/domain/errors";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";

const gradeSchema = z.object({
  token: z.string().min(1),
  score: z.number().finite().nonnegative(),
  expectedVersion: z.number().int().nonnegative(),
  confirmOverwrite: z.boolean().default(false),
  note: z.string().trim().max(240).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "grade-write", 120, 240);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const command = gradeSchema.parse(await request.json());
    return ok(await withRepository("write", (repo) => recordGrade(repo, actor, { ...command, idempotencyKey })));
  } catch (error) {
    return apiError(error);
  }
}
