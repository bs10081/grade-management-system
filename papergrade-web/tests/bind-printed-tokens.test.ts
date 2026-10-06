import { describe, expect, it } from "vitest";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";
import type { Repository } from "@/lib/repository/repository";
import { applyPrintedTokenBinding, planPrintedTokenBinding } from "@/scripts/bind-printed-tokens";

/**
 * 紙上 token 綁定（scripts/bind-printed-tokens.ts）的行為測試。
 *
 * 要守住的不是「函數有跑」，而是學生手上那張紙在 web 端掃得進、
 * 且舊紙本留下可稽核的取代鏈。
 */

const ASSESSMENT_ID = "assessment-hw1";

// 與 generate_la_worksheet.py 的輸出同形：名單 + legacy token（7 字元）。
// 學號用 seed 裡已有、且在 assessment-hw1 已有 active 紙本的兩位學生。
const roster = [
  { studentNo: "113213001", name: "林安妤" },
  { studentNo: "113213002", name: "陳柏宇" },
];
const tokens = ["9R9JDGW", "9FHGDH2"];

function plan(repo: Repository) {
  return planPrintedTokenBinding(repo, {
    courseId: DEMO_COURSE_ID, assessmentId: ASSESSMENT_ID, roster, tokens,
  });
}

describe("printed paper token binding", () => {
  it("binds printed legacy tokens and supersedes the web-minted papers", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;

    const result = plan(repo);
    expect(result.entries).toHaveLength(2);
    expect(result.alreadyBound).toHaveLength(0);
    expect(result.entries.map((entry) => entry.tokenFormat)).toEqual(["legacy", "legacy"]);

    const applied = applyPrintedTokenBinding(repo, teacher, result, {
      courseId: DEMO_COURSE_ID, assessmentId: ASSESSMENT_ID, reason: "綁定已印出之紙本",
    });
    expect(applied.bound).toBe(2);
    expect(applied.auditIds).toHaveLength(2);

    const ownerByStudentId: Record<string, string> = { "113213001": "user-amy", "113213002": "user-ben" };
    for (const [index, token] of tokens.entries()) {
      const paper = repo.findPaperByToken(token)!;
      expect(paper.assessmentId).toBe(ASSESSMENT_ID);
      expect(paper.status).toBe("active");
      expect(paper.version).toBe(2);
      expect(paper.studentUserId).toBe(ownerByStudentId[roster[index].studentNo]);
    }

    const superseded = repo.state().papers.filter((paper) => paper.status === "superseded");
    expect(superseded).toHaveLength(2);
    for (const paper of superseded) {
      expect(paper.assessmentId).toBe(ASSESSMENT_ID);
      const replacement = repo.findPaperById(paper.supersededByPaperId!);
      expect(replacement?.status).toBe("active");
      expect(replacement?.token).not.toBe(paper.token);
    }

    const audits = repo.state().auditEvents.filter((event) => event.action === "paper.reissued");
    expect(audits).toHaveLength(2);
    expect(audits.every((event) => event.courseId === DEMO_COURSE_ID)).toBe(true);
  });

  it("reports already-bound students instead of minting a second paper", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;

    applyPrintedTokenBinding(repo, teacher, plan(repo), {
      courseId: DEMO_COURSE_ID, assessmentId: ASSESSMENT_ID, reason: "第一次綁定",
    });

    const replay = plan(repo);
    expect(replay.entries).toHaveLength(0);
    expect(replay.alreadyBound).toEqual(["113213001", "113213002"]);
    expect(repo.state().papers.filter((paper) => paper.status === "active"
      && paper.assessmentId === ASSESSMENT_ID && tokens.includes(paper.token))).toHaveLength(2);
  });

  it("refuses the whole batch when a roster student is not in the course", () => {
    const repo = createMemoryRepository(makeSeedState());
    const foreign = [...roster, { studentNo: "113900001", name: "校外生" }];
    expect(() => planPrintedTokenBinding(repo, {
      courseId: DEMO_COURSE_ID, assessmentId: ASSESSMENT_ID, roster: foreign,
      tokens: [...tokens, "96SEDJ6"],
    })).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR", status: 400 }));
    expect(repo.state().papers.every((paper) => paper.status === "active")).toBe(true);
    expect(repo.state().auditEvents).toHaveLength(0);
  });

  it("rejects a printed token already bound to another assessment", () => {
    const repo = createMemoryRepository(makeSeedState());
    // 模擬同一張紙被拿去掃別場：紙上 token 已綁在 assessment-quiz1。
    const other = repo.state().papers.find((paper) => paper.assessmentId === "assessment-quiz1")!;
    repo.savePaper({ ...other, token: tokens[0] });

    expect(() => plan(repo)).toThrowError(expect.objectContaining({
      code: "VALIDATION_ERROR", status: 400,
    }));
  });
});
