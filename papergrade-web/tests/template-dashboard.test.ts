import { describe, expect, it } from "vitest";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";
import { applyTemplate, createTemplate } from "@/lib/domain/template-service";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";

describe("course templates", () => {
  it("creates and applies a modular assessment template for every student", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const template = createTemplate(repo, teacher, DEMO_COURSE_ID, {
      name: "個案分析", description: "每月個案作業", assessmentTitle: "個案分析 2",
      category: "assignment", maxScore: 10, weight: 15, riskThreshold: 6,
    });
    const beforePapers = repo.state().papers.length;
    const applied = applyTemplate(repo, teacher, template.id, 1, "apply-case-2", "個案分析二");
    expect(applied.paperCount).toBe(4);
    expect(applied.assessment).toMatchObject({ title: "個案分析二", createdFromTemplateId: template.id });
    expect(repo.state().papers).toHaveLength(beforePapers + 4);
    expect(new Set(repo.state().papers.slice(-4).map((paper) => paper.token)).size).toBe(4);

    const replay = applyTemplate(repo, teacher, template.id, 1, "apply-case-2", "個案分析二");
    expect(replay.idempotentReplay).toBe(true);
    expect(repo.state().papers).toHaveLength(beforePapers + 4);
  });

  it("carries the template lesson date onto the generated assessment", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const dated = createTemplate(repo, teacher, DEMO_COURSE_ID, {
      name: "第五週學習單", description: "課後掃碼登分", assessmentTitle: "第 5 週作業（10/5）",
      category: "worksheet", maxScore: 100, weight: 1, riskThreshold: 60, lessonDate: "2026-10-05",
    });
    const undated = createTemplate(repo, teacher, DEMO_COURSE_ID, {
      name: "無日期範本", description: "", assessmentTitle: "臨時評量",
      category: "quiz", maxScore: 10, weight: 5, riskThreshold: 6,
    });

    const applied = applyTemplate(repo, teacher, dated.id, 1, "apply-dated", "第 5 週作業（10/5）");
    expect(applied.assessment.lessonDate).toBe("2026-10-05");
    expect(applyTemplate(repo, teacher, undated.id, 1, "apply-undated").assessment.lessonDate).toBeUndefined();
  });

  it("rejects stale template versions and lets assistants create templates", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const ta = repo.findUser("user-ta")!;
    const template = repo.state().templates[0];
    expect(() => applyTemplate(repo, teacher, template.id, 0, "stale-template"))
      .toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT", status: 409 }));
    const created = createTemplate(repo, ta, DEMO_COURSE_ID, {
      name: "助教建立", description: "週次學習單", assessmentTitle: "第 6 週學習單", category: "worksheet",
      maxScore: 100, weight: 1, riskThreshold: 60,
    });
    expect(created.createdBy).toBe(ta.id);
    expect(() => createTemplate(repo, repo.findUser("user-amy")!, DEMO_COURSE_ID, {
      name: "不允許", description: "", assessmentTitle: "不允許", category: "quiz",
      maxScore: 10, weight: 10, riskThreshold: 6,
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});

describe("teacher risk dashboard", () => {
  it("sorts critical learners first and explains the warning", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const dashboard = getTeacherDashboard(repo, teacher, DEMO_COURSE_ID);
    expect(dashboard.summary).toMatchObject({ students: 4, critical: 3, onTrack: 1 });
    expect(dashboard.students[0].risk).toBe("critical");
    expect(dashboard.students.find((row) => row.student.id === "user-david")?.reasons)
      .toContain("尚缺 2 筆成績");
  });

  it("is available to assistants with the same rows as the teacher", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const ta = repo.findUser("user-ta")!;
    expect(getTeacherDashboard(repo, ta, DEMO_COURSE_ID).summary)
      .toEqual(getTeacherDashboard(repo, teacher, DEMO_COURSE_ID).summary);
    expect(() => getTeacherDashboard(repo, repo.findUser("user-amy")!, DEMO_COURSE_ID))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});
