import { NextRequest } from "next/server";
import { apiError, ok } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    const courseId = request.nextUrl.searchParams.get("courseId") ?? DEMO_COURSE_ID;
    return ok(await withRepository("read", (repo) => getTeacherDashboard(repo, actor, courseId)));
  } catch (error) {
    return apiError(error);
  }
}
