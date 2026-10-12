import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { recordScanAttendance } from "@/lib/domain/attendance-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  courseId: z.string().min(1),
  token: z.string().min(1).max(64),
  date: z.iso.date(),
  mode: z.enum(["absent", "late"]),
  note: z.string().trim().max(240).default(""),
  reason: z.string().trim().max(240).optional(),
  confirmCorrection: z.boolean().optional(),
});

/**
 * 掃描出缺勤：QR 只用於辨認學生；日期與模式由操作者選定。
 * 限流預算獨立於作業登分掃描，且足以涵蓋完整班級點名。
 */
export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "attendance-scan", 240, 480);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = schema.parse(await request.json());
    return privateNoStore(ok(await withRepository("write", (repo) => recordScanAttendance(
      repo, actor, { ...input, idempotencyKey },
    )), { status: 201 }));
  } catch (error) {
    return apiError(error);
  }
}
