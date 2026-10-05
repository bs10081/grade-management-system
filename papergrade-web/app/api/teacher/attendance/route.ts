import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { recordAttendance } from "@/lib/domain/academic-policy-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  courseId: z.string().min(1),
  studentUserId: z.string().min(1),
  date: z.iso.date(),
  recordType: z.enum(["absent", "late", "leave"]),
  note: z.string().trim().max(240).default(""),
});

export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "attendance-write", 60, 120);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) throw errors.validation("必須提供有效的 Idempotency-Key header。");
    const input = schema.parse(await request.json());
    return ok(await withRepository("write", (repo) => recordAttendance(
      repo, actor, { ...input, idempotencyKey },
    )), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
