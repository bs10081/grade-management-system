import { describe, expect, it } from "vitest";
import { createMemoryRepository } from "@/lib/repository/memory";
import { makeSeedState } from "@/lib/repository/seed";
import { recordGrade } from "@/lib/domain/grade-service";
import { tokenFromBody } from "@/lib/domain/token";

const davidPaper = tokenFromBody("Q5X9CV2JRL");
const amyPaper = tokenFromBody("7K9M3QW2XA");

describe("grade write safety", () => {
  it("records a new grade and an append-only audit event", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    const result = recordGrade(repo, ta, {
      token: davidPaper, score: 8, expectedVersion: 0, confirmOverwrite: false,
      idempotencyKey: "scan-david-hw-1",
    });
    expect(result.grade).toMatchObject({ score: 8, version: 1, maxScore: 10 });
    expect(repo.state().auditEvents).toHaveLength(1);
    expect(repo.state().auditEvents[0]).toMatchObject({
      actorId: ta.id, action: "grade.created", oldValue: null,
      newValue: { score: 8, status: "normal", version: 1 },
    });
  });

  it("replays the same idempotency key without a second write or event", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    const command = {
      token: davidPaper, score: 7, expectedVersion: 0, confirmOverwrite: false,
      idempotencyKey: "network-retry-1",
    };
    expect(recordGrade(repo, ta, command).idempotentReplay).toBe(false);
    expect(recordGrade(repo, ta, command).idempotentReplay).toBe(true);
    expect(repo.state().auditEvents).toHaveLength(1);
    expect(repo.findGrade("user-david", "assessment-hw1")?.version).toBe(1);
  });

  it("rejects reuse of an idempotency key for a different score", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    recordGrade(repo, ta, { token: davidPaper, score: 7, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "same-key" });
    expect(() => recordGrade(repo, ta, { token: davidPaper, score: 8, expectedVersion: 0, confirmOverwrite: false, idempotencyKey: "same-key" }))
      .toThrowError(expect.objectContaining({ code: "IDEMPOTENCY_MISMATCH", status: 409 }));
  });

  it("requires explicit overwrite confirmation", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    expect(() => recordGrade(repo, ta, {
      token: amyPaper, score: 9, expectedVersion: 1, confirmOverwrite: false,
      idempotencyKey: "overwrite-without-confirmation",
    })).toThrowError(expect.objectContaining({ code: "OVERWRITE_CONFIRMATION_REQUIRED", status: 409 }));
  });

  it("detects an optimistic version conflict instead of silently overwriting", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    expect(() => recordGrade(repo, ta, {
      token: amyPaper, score: 9, expectedVersion: 0, confirmOverwrite: true,
      idempotencyKey: "stale-version",
    })).toThrowError(expect.objectContaining({
      code: "VERSION_CONFLICT", status: 409,
      details: expect.objectContaining({ current_score: 8, current_version: 1, last_actor_name: "助教明哲" }),
    }));
  });

  it("validates score against the resolved assessment", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    expect(() => recordGrade(repo, ta, {
      token: davidPaper, score: 11, expectedVersion: 0, confirmOverwrite: false,
      idempotencyKey: "out-of-range",
    })).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 400 }));
  });
});
