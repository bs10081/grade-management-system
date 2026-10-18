import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, ok, privateNoStore } from "@/lib/http";
import { requireUser } from "@/lib/auth";
import { getCurrentUser } from "@/lib/session";
import { withRepository } from "@/lib/repository/provider";
import { getGradingList } from "@/lib/domain/grading-list-service";

const querySchema = z.object({
  courseId: z.string().min(1),
  assessmentId: z.string().min(1).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    const query = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
    return privateNoStore(
      ok(await withRepository("read", (repo) => getGradingList(repo, actor, query.courseId, query.assessmentId))),
    );
  } catch (error) {
    return apiError(error);
  }
}
