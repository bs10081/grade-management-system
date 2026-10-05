import { describe, expect, it } from "vitest";
import { createMemoryRepository } from "@/lib/repository/memory";
import { makeSeedState } from "@/lib/repository/seed";
import { resolvePaper, listStudentPapers } from "@/lib/domain/paper-service";
import { recordGrade } from "@/lib/domain/grade-service";
import { tokenFromBody } from "@/lib/domain/token";
import { userForSessionId } from "@/lib/session";

describe("role and ownership boundaries", () => {
  it("lets a student read only their own papers", () => {
    const repo = createMemoryRepository(makeSeedState());
    const amy = repo.findUser("user-amy")!;
    const own = resolvePaper(repo, amy, tokenFromBody("7K9M3QW2XA"));
    expect(own.student.id).toBe(amy.id);
    expect(listStudentPapers(repo, amy)).toHaveLength(2);

    expect(() => resolvePaper(repo, amy, tokenFromBody("M4R8YC6TQP")))
      .toThrowError(expect.objectContaining({ code: "TOKEN_NOT_FOUND", status: 404 }));
  });

  it("conceals a valid foreign token with the same response as a missing token", () => {
    const repo = createMemoryRepository(makeSeedState());
    const amy = repo.findUser("user-amy")!;
    const foreign = () => resolvePaper(repo, amy, tokenFromBody("M4R8YC6TQP"));
    const missing = () => resolvePaper(repo, amy, tokenFromBody("Z8X7C6V5BN"));
    for (const action of [foreign, missing]) {
      try { action(); throw new Error("expected failure"); }
      catch (error) {
        expect(error).toMatchObject({ code: "TOKEN_NOT_FOUND", status: 404 });
      }
    }
  });

  it("allows course staff to resolve but never lets a student write a grade", () => {
    const repo = createMemoryRepository(makeSeedState());
    const ta = repo.findUser("user-ta")!;
    expect(resolvePaper(repo, ta, tokenFromBody("M4R8YC6TQP")).permissions.canWrite).toBe(true);

    const amy = repo.findUser("user-amy")!;
    expect(() => recordGrade(repo, amy, {
      token: tokenFromBody("7K9M3QW2XA"), score: 9, expectedVersion: 1,
      confirmOverwrite: true, idempotencyKey: "student-must-not-write",
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });

  it("does not trust an arbitrary cookie value as a user id", () => {
    const repo = createMemoryRepository(makeSeedState());
    expect(userForSessionId("user-teacher", repo)).toBeUndefined();
    expect(userForSessionId("ssn_5Xa7pC3rW8nJ", repo)?.role).toBe("teacher");
  });
});
