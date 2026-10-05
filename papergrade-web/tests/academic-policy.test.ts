import { describe, expect, it } from "vitest";
import {
  createMakeupAssessment,
  isLeaveBypassed,
  publicationPreview,
  recordAttendance,
  resolveEffectiveGrade,
  setAssessmentPublication,
} from "@/lib/domain/academic-policy-service";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";
import { resolvePaper } from "@/lib/domain/paper-service";
import { tokenFromBody } from "@/lib/domain/token";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

describe("academic policies", () => {
  it("derives leave bypass retroactively but never for absent or undated assessments", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const assessment = repo.findAssessment("assessment-hw1")!;
    expect(resolveEffectiveGrade(repo, "user-amy", assessment.id)).toMatchObject({
      bypassed: false, effective: { score: 8, source: "primary" },
    });

    recordAttendance(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: assessment.lessonDate!,
      recordType: "leave", note: "核准病假", idempotencyKey: "leave-amy",
    });
    expect(isLeaveBypassed(repo, "user-amy", assessment)).toBe(true);
    expect(resolveEffectiveGrade(repo, "user-amy", assessment.id)).toMatchObject({ bypassed: true, effective: null });
    const row = getTeacherDashboard(repo, teacher, DEMO_COURSE_ID).students
      .find((item) => item.student.id === "user-amy");
    expect(row).toMatchObject({ bypassedCount: 1, missingCount: 0 });

    const absentRepo = createMemoryRepository(makeSeedState());
    recordAttendance(absentRepo, absentRepo.findUser("user-teacher")!, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: assessment.lessonDate!,
      recordType: "absent", note: "曠課", idempotencyKey: "absent-amy",
    });
    expect(isLeaveBypassed(absentRepo, "user-amy", absentRepo.findAssessment(assessment.id)!)).toBe(false);
    expect(isLeaveBypassed(repo, "user-amy", repo.findAssessment("assessment-quiz1")!)).toBe(false);
  });

  it("hides an unpublished score, publishes from an exact preview, and hides it again on withdrawal", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const amy = repo.findUser("user-amy")!;
    const current = repo.findAssessment("assessment-hw1")!;
    repo.saveAssessment({
      ...current, resultsState: "draft", resultsPublishedAt: undefined,
      resultsPublishedBy: undefined, publicationVersion: 2,
    });
    const hidden = resolvePaper(repo, amy, tokenFromBody("7K9M3QW2XA"));
    expect(hidden.grade).toMatchObject({ state: "not_published", score: null, version: 0 });

    const preview = publicationPreview(repo, teacher, current.id);
    expect(preview).toMatchObject({ gradeCount: 3, studentCount: 4 });
    const published = setAssessmentPublication(repo, teacher, current.id, {
      publish: true, expectedVersion: 2, previewChecksum: preview.checksum,
      reason: "完成批改後公布", idempotencyKey: "publish-hw1",
    });
    expect(published.assessment).toMatchObject({ resultsState: "published", publicationVersion: 3 });
    expect(resolvePaper(repo, amy, tokenFromBody("7K9M3QW2XA")).grade)
      .toMatchObject({ state: "published", score: 8, version: 1 });

    const withdrawPreview = publicationPreview(repo, teacher, current.id);
    setAssessmentPublication(repo, teacher, current.id, {
      publish: false, expectedVersion: 3, previewChecksum: withdrawPreview.checksum,
      reason: "發現資料需重新核對", idempotencyKey: "withdraw-hw1",
    });
    expect(resolvePaper(repo, amy, tokenFromBody("7K9M3QW2XA")).grade)
      .toMatchObject({ state: "not_published", score: null, version: 0 });
    expect(repo.state().auditEvents.map((item) => item.action).slice(-2)).toEqual([
      "assessment.results_published", "assessment.results_withdrawn",
    ]);
  });

  it("rejects a publication when the preview checksum has drifted", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const assessment = repo.findAssessment("assessment-hw1")!;
    repo.saveAssessment({
      ...assessment, resultsState: "draft", resultsPublishedAt: undefined,
      resultsPublishedBy: undefined, publicationVersion: 2,
    });
    const preview = publicationPreview(repo, teacher, assessment.id);
    const grade = repo.findGrade("user-amy", assessment.id)!;
    repo.saveGrade({ ...grade, score: 7, version: 2, updatedAt: new Date().toISOString() });
    expect(() => setAssessmentPublication(repo, teacher, assessment.id, {
      publish: true, expectedVersion: 2, previewChecksum: preview.checksum,
      reason: "嘗試使用舊預覽", idempotencyKey: "stale-publication",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT", status: 409 }));
  });

  it("applies multiple makeup policies in date order and preserves provenance", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const primary = repo.findAssessment("assessment-quiz1")!;
    repo.saveAssessment({ ...primary, category: "midterm", assessmentDate: "2026-06-01" });

    const maxMakeup = createMakeupAssessment(repo, teacher, primary.id, {
      title: "期中補考一", assessmentDate: "2026-06-10", scorePolicy: "max",
      idempotencyKey: "makeup-max",
    }).assessment;
    repo.saveGrade({
      id: "grade-amy-makeup-max", studentUserId: "user-amy", assessmentId: maxMakeup.id,
      score: 10, status: "normal", version: 1, updatedAt: new Date().toISOString(),
      updatedBy: teacher.id, locked: false,
    });
    expect(resolveEffectiveGrade(repo, "user-amy", primary.id).effective)
      .toMatchObject({ score: 16, source: "primary" });

    const replaceMakeup = createMakeupAssessment(repo, teacher, primary.id, {
      title: "期中補考二", assessmentDate: "2026-06-20", scorePolicy: "replace",
      idempotencyKey: "makeup-replace",
    }).assessment;
    repo.saveGrade({
      id: "grade-amy-makeup-replace", studentUserId: "user-amy", assessmentId: replaceMakeup.id,
      score: 8, status: "normal", version: 1, updatedAt: new Date().toISOString(),
      updatedBy: teacher.id, locked: false,
    });
    expect(resolveEffectiveGrade(repo, "user-amy", primary.id).effective)
      .toMatchObject({ score: 8, source: "makeup", policy: "replace" });

    const latestMakeup = createMakeupAssessment(repo, teacher, primary.id, {
      title: "期中重考", assessmentDate: "2026-06-30", scorePolicy: "latest",
      idempotencyKey: "makeup-latest",
    }).assessment;
    repo.saveGrade({
      id: "grade-amy-makeup-latest", studentUserId: "user-amy", assessmentId: latestMakeup.id,
      score: 12, status: "normal", version: 1, updatedAt: new Date().toISOString(),
      updatedBy: teacher.id, locked: false,
    });
    expect(resolveEffectiveGrade(repo, "user-amy", primary.id).effective)
      .toMatchObject({ score: 12, source: "makeup", policy: "latest", assessment: { id: latestMakeup.id } });
    expect(repo.state().papers.filter((paper) => paper.assessmentId === latestMakeup.id)).toHaveLength(4);
  });

  it("uses the course lock for attendance, makeup, and publication mutations", () => {
    const state = makeSeedState();
    state.courses[0].isLocked = true;
    state.courses[0].lockedAt = new Date().toISOString();
    state.courses[0].lockedBy = "user-teacher";
    const repo = createMemoryRepository(state);
    const teacher = repo.findUser("user-teacher")!;
    expect(() => recordAttendance(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-10",
      recordType: "leave", note: "病假", idempotencyKey: "locked-attendance",
    })).toThrowError(expect.objectContaining({ code: "COURSE_LOCKED", status: 423 }));
    const assessment = repo.findAssessment("assessment-hw1")!;
    const preview = publicationPreview(repo, teacher, assessment.id);
    expect(() => setAssessmentPublication(repo, teacher, assessment.id, {
      publish: false, expectedVersion: 1, previewChecksum: preview.checksum,
      reason: "鎖定時撤回", idempotencyKey: "locked-publication",
    })).toThrowError(expect.objectContaining({ code: "COURSE_LOCKED", status: 423 }));
  });
});
