import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "course-list", 120, 240);
    return ok(await withRepository("read", (repo) => repo.state().courses
      .filter((course) => course.memberIds.includes(actor.id))
      .map((course) => ({ id: course.id, name: course.name, term: course.term, role: actor.role }))));
  } catch (error) {
    return apiError(error);
  }
}

