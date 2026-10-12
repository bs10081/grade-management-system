import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";

/**
 * 全班即時成績 API：僅教職＋課程成員（getTeacherDashboard 內建 requireStaff
 * 與 membership 檢查，學生一律 404）。私人 no-store：未公布成績不能進任何快取。
 * 回傳含 server-side calculatedAt，供自動刷新顯示最後成功更新時間。
 */
export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "dashboard-read", 240, 480);
    const courseId = z.string().min(1).parse(request.nextUrl.searchParams.get("courseId"));
    return privateNoStore(ok(await withRepository("read", (repo) => getTeacherDashboard(repo, actor, courseId))));
  } catch (error) {
    return apiError(error);
  }
}
