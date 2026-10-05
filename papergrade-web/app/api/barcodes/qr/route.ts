import { NextRequest } from "next/server";
import bwipjs from "bwip-js";
import { requireTeacher, requireUser } from "@/lib/auth";
import { enforceUserAndNetworkRateLimit } from "@/lib/auth/rate-limit";
import { applicationBaseUrl, configuredAuthenticationMode } from "@/lib/auth/config";
import { errors } from "@/lib/domain/errors";
import { assertValidToken } from "@/lib/domain/token";
import { apiError } from "@/lib/http";
import { withRepository } from "@/lib/repository/provider";
import { getCurrentUser } from "@/lib/session";

export async function GET(request: NextRequest) {
  try {
    const actor = requireUser(await getCurrentUser());
    requireTeacher(actor);
    await enforceUserAndNetworkRateLimit(request, actor.id, "paper-qr-render", 60, 120);
    const token = assertValidToken(request.nextUrl.searchParams.get("token") ?? "");
    await withRepository("read", (repo) => {
      const paper = repo.findPaperByToken(token);
      const course = paper ? repo.findCourse(paper.courseId) : undefined;
      if (!paper || paper.status !== "active" || !course?.memberIds.includes(actor.id)) throw errors.notFound("紙本");
    });
    const base = configuredAuthenticationMode() === "oidc" ? applicationBaseUrl() : new URL(request.nextUrl.origin);
    const target = new URL(`/p/${token}`, base).href;
    const options = {
      bcid: "qrcode", text: target, scale: 5, eclevel: "Q",
      paddingwidth: 4, paddingheight: 4, backgroundcolor: "FFFFFF",
    } as Parameters<typeof bwipjs.toBuffer>[0] & { eclevel: string };
    const png = await bwipjs.toBuffer(options);
    return new Response(new Uint8Array(png), {
      headers: { "content-type": "image/png", "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
    });
  } catch (error) {
    return apiError(error);
  }
}
