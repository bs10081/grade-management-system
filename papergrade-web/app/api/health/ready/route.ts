import { NextResponse } from "next/server";
import { configuredRepositoryAdapter, withRepository } from "@/lib/repository/provider";
import { assertAuthenticationConfiguration, configuredAuthenticationMode } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    assertAuthenticationConfiguration();
    const result = await withRepository("read", (repo) => ({
      users: repo.state().users.length,
      courses: repo.state().courses.length,
    }));
    return NextResponse.json({
      status: "ready",
      repository: configuredRepositoryAdapter(),
      authentication: configuredAuthenticationMode(),
      records: result,
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("readiness check failed", error);
    return NextResponse.json({ status: "not_ready" }, {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
}
