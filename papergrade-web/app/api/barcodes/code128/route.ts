import { NextRequest } from "next/server";
import bwipjs from "bwip-js";
import { apiError } from "@/lib/http";
import { errors } from "@/lib/domain/errors";

export async function GET(request: NextRequest) {
  try {
    const value = request.nextUrl.searchParams.get("value")?.toUpperCase() ?? "";
    if (!/^PGSCORE:(?:\d|10)$/.test(value)) throw errors.invalidScoreCode();
    const png = await bwipjs.toBuffer({
      bcid: "code128",
      text: value,
      scale: 3,
      height: 13,
      includetext: true,
      textxalign: "center",
      backgroundcolor: "FFFFFF",
    });
    return new Response(new Uint8Array(png), {
      headers: {
        "content-type": "image/png",
        "cache-control": "public, max-age=86400, immutable",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
