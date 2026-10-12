import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { listAttendanceForDate, recordAttendanceEvent } from "@/lib/domain/attendance-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  courseId: z.string().min(1),
  studentUserId: z.string().min(1),
  date: z.iso.date(),
  recordType: z.enum(["absent", "late", "leave"]),
  note: z.string().trim().max(240).default(""),
  reason: z.string().trim().max(240).default(""),
  confirmCorrection: z.boolean().optional(),
});

/**
 * 手動出缺勤登記／更正（全班名單選人／學號搜尋的備援路徑）。
 * 與掃描共用同一個有效狀態模型：既有不同狀態不可默默覆寫，
 * 必須 confirmCorrection + 原因，舊事件保留為 superseded。
 */
export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "attendance-write", 60, 120);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) throw errors.validation("必須提供有效的 Idempotency-Key header。");
    const input = schema.parse(await request.json());
    return ok(await withRepository("write", (repo) => recordAttendanceEvent(
      repo, actor, { ...input, idempotencyKey },
    )), { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}

/** 該日上課名單：有效狀態、歧義衝突清單與未判定人數。 */
export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "attendance-read", 240, 480);
    const params = request.nextUrl.searchParams;
    const query = z.object({
      courseId: z.string().min(1),
      date: z.iso.date(),
    }).parse({
      courseId: params.get("courseId") ?? undefined,
      date: params.get("date") ?? undefined,
    });
    return privateNoStore(ok(await withRepository("read", (repo) => listAttendanceForDate(
      repo, actor, query.courseId, query.date,
    ))));
  } catch (error) {
    return apiError(error);
  }
}
