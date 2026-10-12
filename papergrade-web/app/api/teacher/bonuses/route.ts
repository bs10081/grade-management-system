import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { createBonus, listBonusHistory } from "@/lib/domain/bonus-service";
import { errors } from "@/lib/domain/errors";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  courseId: z.string().min(1),
  studentUserId: z.string().min(1),
  date: z.iso.date(),
  target: z.enum(["semester", "assessment", "interaction"]),
  assessmentId: z.string().min(1).optional(),
  points: z.number().positive(),
  reason: z.string().trim().min(3).max(240),
});

/** 加分帳本：獨立紀錄，不改原始成績。assessment 目標以紙本尺度輸入。 */
export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "bonus-write", 120, 240);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw errors.validation("必須提供有效的 Idempotency-Key header。");
    }
    const input = schema.parse(await request.json());
    return privateNoStore(ok(await withRepository("write", (repo) => createBonus(
      repo, actor, { ...input, idempotencyKey },
    )), { status: 201 }));
  } catch (error) {
    return apiError(error);
  }
}

/** 某生加分歷史（含已撤銷，供追溯）。僅課程成員的教職可讀。 */
export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "bonus-read", 240, 480);
    const params = request.nextUrl.searchParams;
    const query = z.object({
      courseId: z.string().min(1),
      studentUserId: z.string().min(1),
    }).parse({
      courseId: params.get("courseId") ?? undefined,
      studentUserId: params.get("studentUserId") ?? undefined,
    });
    return privateNoStore(ok(await withRepository("read", (repo) => listBonusHistory(
      repo, actor, query.courseId, query.studentUserId,
    ))));
  } catch (error) {
    return apiError(error);
  }
}
