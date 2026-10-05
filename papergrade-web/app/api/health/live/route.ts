import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ status: "ok", service: "papergrade-web" }, {
    headers: { "cache-control": "no-store" },
  });
}

