import { NextRequest } from "next/server";
import { apiError, ok } from "@/lib/http";
import { requireTeacher, requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { DEMO_COURSE_ID } from "@/lib/repository/seed";

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    requireTeacher(actor);
    const courseId = request.nextUrl.searchParams.get("courseId") ?? DEMO_COURSE_ID;
    const events = await withRepository("read", (repo) => repo.state().auditEvents
      .filter((event) => event.courseId === courseId)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    return ok(events);
  } catch (error) {
    return apiError(error);
  }
}
