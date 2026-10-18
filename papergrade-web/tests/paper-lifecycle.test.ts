import { describe, expect, it } from "vitest";
import { reissuePaper, revokePaper } from "@/lib/domain/paper-lifecycle-service";
import { resolvePaper } from "@/lib/domain/paper-service";
import { tokenFromBody } from "@/lib/domain/token";
import { createMemoryRepository } from "@/lib/repository/memory";
import { makeSeedState } from "@/lib/repository/seed";

describe("paper token lifecycle", () => {
  it("reissues with a new token, supersedes the old paper, and replays idempotently", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const oldToken = tokenFromBody("7K9M3QW2XA");
    const oldPaper = repo.findPaperByToken(oldToken)!;
    const first = reissuePaper(repo, teacher, oldPaper.id, 1, "原考卷遺失，核准補印", "reissue-1");

    expect(first.paper).toMatchObject({ status: "active", version: 2 });
    expect(first.paper.token).not.toBe(oldToken);
    expect(repo.findPaperById(oldPaper.id)).toMatchObject({
      status: "superseded", supersededByPaperId: first.paper.id,
    });
    expect(repo.state().auditEvents).toHaveLength(1);
    expect(JSON.stringify(repo.state().idempotency)).not.toContain(first.paper.token);

    const replay = reissuePaper(repo, teacher, oldPaper.id, 1, "原考卷遺失，核准補印", "reissue-1");
    expect(replay).toMatchObject({ idempotentReplay: true, paper: { id: first.paper.id, token: first.paper.token } });
    expect(repo.state().papers.filter((paper) => paper.studentUserId === "user-amy" && paper.assessmentId === "assessment-hw1"))
      .toHaveLength(2);

    expect(() => resolvePaper(repo, repo.findUser("user-amy")!, oldToken))
      .toThrowError(expect.objectContaining({ code: "TOKEN_SUPERSEDED", status: 410 }));
  });

  it("revokes an active paper for staff and rejects stale versions or students", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const paper = repo.findPaperByToken(tokenFromBody("M4R8YC6TQP"))!;
    expect(() => revokePaper(repo, repo.findUser("user-amy")!, paper.id, 1, "學生無權", "student-revoke"))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
    expect(() => revokePaper(repo, teacher, paper.id, 2, "錯誤版本", "stale-revoke"))
      .toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT" }));

    const result = revokePaper(repo, repo.findUser("user-ta")!, paper.id, 1, "印刷內容錯誤，永久作廢", "revoke-1");
    expect(result.paper).toMatchObject({ status: "revoked", version: 1 });
    expect(() => resolvePaper(repo, repo.findUser("user-ben")!, paper.token))
      .toThrowError(expect.objectContaining({ code: "TOKEN_REVOKED", status: 410 }));
  });
});

