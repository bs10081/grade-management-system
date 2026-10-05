import { NextRequest } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { resolveDiscrepancyReport } from "@/lib/domain/discrepancy-service";
import { apiError, ok } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

const schema = z.object({
  resolution: z.enum(["resolved", "rejected"]),
  resolutionNote: z.string().trim().min(3).max(240),
});

export async function PATCH(request: NextRequest, context: { params: Promise<{ reportId: string }> }) {
  try {
    const actor = requireUser(await getCurrentUser());
    await enforceUserAndNetworkRateLimit(request, actor.id, "discrepancy-resolve", 40, 80);
    const input = schema.parse(await request.json());
    const { reportId } = await context.params;
    return ok(await withRepository("write", (repo) => resolveDiscrepancyReport(
      repo, actor, reportId, input.resolution, input.resolutionNote,
    )));
  } catch (error) {
    return apiError(error);
  }
}

