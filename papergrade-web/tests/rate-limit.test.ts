import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { enforceRateLimit, requestNetworkIdentity } from "@/lib/auth/rate-limit";

describe("server-side rate limiting", () => {
  afterEach(() => {
    delete process.env.PAPERGRADE_REPOSITORY;
    delete process.env.PAPERGRADE_TRUST_PROXY;
  });

  it("rejects requests over the fixed-window limit and reports retry timing", async () => {
    process.env.PAPERGRADE_REPOSITORY = "memory";
    const now = new Date("2026-07-16T12:00:10.000Z");
    const input = { scope: "test-limit-a", identity: "actor-a", limit: 2, windowSeconds: 60, now };
    await enforceRateLimit(input);
    await enforceRateLimit(input);
    await expect(enforceRateLimit(input)).rejects.toMatchObject({
      code: "RATE_LIMITED", status: 429, details: { retryAfter: 50 },
    });
  });

  it("trusts forwarded addresses only behind an explicitly trusted proxy", () => {
    const request = new NextRequest("https://papergrade.example/api", {
      headers: { "x-forwarded-for": "203.0.113.42, 10.0.0.1" },
    });
    expect(requestNetworkIdentity(request)).toBe("direct:shared");
    process.env.PAPERGRADE_TRUST_PROXY = "1";
    expect(requestNetworkIdentity(request)).toBe("v4:203.0.113");
  });
});

