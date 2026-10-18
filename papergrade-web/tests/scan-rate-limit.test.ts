import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenFromBody } from "@/lib/domain/token";

const { actor } = vi.hoisted(() => ({ actor: { id: "user-ta", displayName: "助教明哲", role: "assistant" } }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => actor }));
import { GET } from "@/app/api/papers/resolve/route";

const token = tokenFromBody("Q5X9CV2JRL");
function scan() {
  return GET(new NextRequest(`https://papergrade.example/api/papers/resolve?token=${token}`));
}

describe("classroom scanning rate limits", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-12T03:37:10Z"));
    process.env.PAPERGRADE_REPOSITORY = "memory";
    delete process.env.PAPERGRADE_TRUST_PROXY;
    globalThis.__papergradeRateLimits = new Map();
    actor.id = "user-ta";
    actor.role = "assistant";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.PAPERGRADE_REPOSITORY;
    delete process.env.PAPERGRADE_TRUST_PROXY;
    globalThis.__papergradeRateLimits = undefined;
  });

  it("allows all 48 classroom papers in one minute through a shared proxy", async () => {
    for (let i = 0; i < 48; i++) {
      const response = await scan();
      expect(response.status, `scan ${i + 1}`).toBe(200);
    }
  });

  it("still rejects the 121st staff scan and recovers next minute", async () => {
    for (let i = 0; i < 120; i++) expect((await scan()).status).toBe(200);
    const blocked = await scan();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("50");
    vi.setSystemTime(new Date("2026-10-12T03:38:00Z"));
    expect((await scan()).status).toBe(200);
  });

  it("allows two staff members to scan a class each on the same network", async () => {
    for (const [id, role] of [["user-ta", "assistant"], ["user-teacher", "teacher"]]) {
      actor.id = id;
      actor.role = role;
      for (let i = 0; i < 48; i++) expect((await scan()).status).toBe(200);
    }
  });
});
