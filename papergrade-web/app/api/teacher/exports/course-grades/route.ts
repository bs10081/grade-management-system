import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { createCourseGradeExport } from "@/lib/domain/export-service";
import { apiError, privateNoStore } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({ courseId: z.string().min(1) });

export async function POST(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "course-grade-export", 10, 30, 60);
    const input = schema.parse(await request.json());
    const result = await withRepository("write", (repo) =>
      createCourseGradeExport(repo, actor, input.courseId));
    const fallback = result.filename.replace(/[^A-Za-z0-9._-]+/g, "-");
    return privateNoStore(new NextResponse(result.content, {
      status: 200,
      headers: {
        "content-type": result.contentType,
        "content-disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
        "x-papergrade-export-id": result.snapshot.id,
        "x-papergrade-export-sha256": result.snapshot.checksum,
        "x-content-type-options": "nosniff",
      },
    }));
  } catch (error) {
    return apiError(error);
  }
}
