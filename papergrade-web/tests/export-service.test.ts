import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createCourseGradeExport } from "@/lib/domain/export-service";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

describe("course grade export", () => {
  it("creates an Excel-ready UTF-8 CSV with a verifiable audit snapshot", () => {
    const repo = createMemoryRepository(makeSeedState());
    const result = createCourseGradeExport(
      repo, repo.findUser("user-teacher")!, DEMO_COURSE_ID,
      new Date("2026-07-16T08:00:00.000Z"),
    );
    expect(result.content.startsWith("\ufeff學號,姓名,課堂互動（%）")).toBe(true);
    expect(result.content).toContain("113213001,林安妤");
    expect(result.snapshot.rowCount).toBe(4);
    expect(result.filename).toBe("papergrade-114-2-管理學-20260716.csv");
    expect(result.snapshot.checksum).toBe(
      createHash("sha256").update(result.content, "utf8").digest("hex"),
    );
    expect(repo.state().exportSnapshots).toEqual([result.snapshot]);
    expect(repo.state().auditEvents[0]).toMatchObject({
      action: "course.grades_exported", targetType: "export", targetId: result.snapshot.id,
    });
  });

  it("uses the course operating timezone rather than UTC for the filename date", () => {
    const repo = createMemoryRepository(makeSeedState());
    const result = createCourseGradeExport(
      repo, repo.findUser("user-teacher")!, DEMO_COURSE_ID,
      new Date("2026-07-15T18:30:00.000Z"),
    );
    expect(result.filename).toContain("20260716.csv");
  });

  it("neutralizes spreadsheet formulas and lets assistants export, students never", () => {
    const state = makeSeedState();
    state.users.find((item) => item.id === "user-amy")!.displayName = "=HYPERLINK(\"bad\")";
    const repo = createMemoryRepository(state);
    const result = createCourseGradeExport(repo, repo.findUser("user-teacher")!, DEMO_COURSE_ID);
    expect(result.content).toContain("\"'=HYPERLINK(\"\"bad\"\")\"");
    const byTa = createCourseGradeExport(repo, repo.findUser("user-ta")!, DEMO_COURSE_ID);
    expect(byTa.snapshot.rowCount).toBe(result.snapshot.rowCount);
    expect(() => createCourseGradeExport(repo, repo.findUser("user-amy")!, DEMO_COURSE_ID))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
  });
});
