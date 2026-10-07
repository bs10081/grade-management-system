import { describe, expect, it } from "vitest";
import {
  calculateStudentCourseGrade,
  getCourseGradeConfiguration,
  updateCourseCategoryWeights,
} from "@/lib/domain/course-grade-service";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

describe("legacy-compatible category formula", () => {
  it("averages items inside a category, then divides by the weights of present categories", () => {
    const state = makeSeedState();
    state.categoryWeights = state.categoryWeights.map((item) => ({
      ...item,
      weight: item.category === "assignment" ? 80 : 40,
    }));
    state.assessments.push({
      id: "assessment-hw2", courseId: DEMO_COURSE_ID, title: "作業二",
      category: "assignment", maxScore: 20, weight: 10, riskThreshold: 12,
      resultsState: "published", resultsPublishedAt: "2026-07-16T08:00:00.000Z",
      resultsPublishedBy: "user-teacher", publicationVersion: 1,
    });
    state.grades.push({
      id: "grade-amy-hw2", studentUserId: "user-amy", assessmentId: "assessment-hw2",
      score: 20, status: "normal", version: 1, updatedAt: "2026-07-16T08:00:00.000Z",
      updatedBy: "user-ta", locked: false,
    });
    const repo = createMemoryRepository(state);
    const result = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");

    // assignment = (80% * 30 + 100% * 10) / 40 = 85%; worksheet = 80%
    // total = (85 * 80 + 80 * 40) / 120 = 83.333...
    expect(result.categories.find((item) => item.category === "assignment")?.score).toBe(85);
    expect(result.totalWeight).toBe(120);
    expect(result.overall).toBe(83.33);
  });

  it("counts missing work as zero but removes approved leave from both item numerator and denominator", () => {
    const state = makeSeedState();
    state.assessments.push({
      id: "assessment-hw2", courseId: DEMO_COURSE_ID, title: "作業二",
      category: "assignment", maxScore: 10, weight: 30, riskThreshold: 6,
      lessonDate: "2026-07-11", resultsState: "draft", publicationVersion: 1,
    });
    const repo = createMemoryRepository(state);
    const before = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(before.categories.find((item) => item.category === "assignment")?.score).toBe(40);
    expect(before.missingCount).toBe(1);

    repo.saveAttendance({
      id: "leave-amy", courseId: DEMO_COURSE_ID, studentUserId: "user-amy",
      date: "2026-07-11", recordType: "leave", note: "核准請假",
      recordedBy: "user-teacher", createdAt: "2026-07-16T08:00:00.000Z",
    });
    const after = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(after.categories.find((item) => item.category === "assignment")?.score).toBe(80);
    expect(after.missingCount).toBe(0);
    expect(after.bypassedCount).toBe(1);
  });

  it("uses cumulative interaction points directly and flags effective raw exam scores below 60", () => {
    const state = makeSeedState();
    state.categoryWeights.push(
      { id: "weight-interaction", courseId: DEMO_COURSE_ID, category: "interaction", weight: 10,
        version: 1, updatedBy: "user-teacher", updatedAt: "2026-07-16T08:00:00.000Z" },
      { id: "weight-midterm", courseId: DEMO_COURSE_ID, category: "midterm", weight: 40,
        version: 1, updatedBy: "user-teacher", updatedAt: "2026-07-16T08:00:00.000Z" },
    );
    state.interactionRecords.push(
      { id: "i1", courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-03-01",
        score: 4, note: "", recordedBy: "user-teacher", createdAt: "2026-03-01T00:00:00.000Z" },
      { id: "i2", courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-03-08",
        score: 6, note: "", recordedBy: "user-teacher", createdAt: "2026-03-08T00:00:00.000Z" },
    );
    state.assessments.push({
      id: "assessment-midterm", courseId: DEMO_COURSE_ID, title: "期中考",
      category: "midterm", maxScore: 80, weight: 1, riskThreshold: 48,
      resultsState: "published", resultsPublishedAt: "2026-07-16T08:00:00.000Z",
      resultsPublishedBy: "user-teacher", publicationVersion: 1,
    });
    state.grades.push({
      id: "grade-amy-midterm", studentUserId: "user-amy", assessmentId: "assessment-midterm",
      score: 59, status: "normal", version: 1, updatedAt: "2026-07-16T08:00:00.000Z",
      updatedBy: "user-ta", locked: false,
    });
    const result = calculateStudentCourseGrade(
      createMemoryRepository(state), DEMO_COURSE_ID, "user-amy",
    );
    expect(result.categories.find((item) => item.category === "interaction")?.score).toBe(10);
    expect(result.categories.find((item) => item.category === "midterm")?.score).toBe(73.75);
    expect(result.rawExamBelow60).toEqual(["期中考"]);
  });
});

describe("category-weight governance", () => {
  it("updates with optimistic versions, audit, idempotency, and no forced 100 total", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const result = updateCourseCategoryWeights(repo, teacher, DEMO_COURSE_ID, {
      weights: [
        { category: "assignment", weight: 80, expectedVersion: 1 },
        { category: "worksheet", weight: 40, expectedVersion: 1 },
      ],
      reason: "依課程大綱調整", idempotencyKey: "weights-1",
    });
    expect(result.configuredWeightTotal).toBe(120);
    expect(result.weights.filter((item) => item.weight > 0).map((item) => item.version)).toEqual([2, 2]);
    expect(repo.state().auditEvents).toHaveLength(2);
    expect(updateCourseCategoryWeights(repo, teacher, DEMO_COURSE_ID, {
      weights: [
        { category: "assignment", weight: 80, expectedVersion: 1 },
        { category: "worksheet", weight: 40, expectedVersion: 1 },
      ],
      reason: "依課程大綱調整", idempotencyKey: "weights-1",
    }).idempotentReplay).toBe(true);
  });

  it("lets assistants read weights, keeps weight writes teacher-only, and blocks changes after course lock", () => {
    const repo = createMemoryRepository(makeSeedState());
    const teacher = repo.findUser("user-teacher")!;
    const ta = repo.findUser("user-ta")!;
    expect(getCourseGradeConfiguration(repo, ta, DEMO_COURSE_ID).configuredWeightTotal).toBeGreaterThan(0);
    expect(() => updateCourseCategoryWeights(repo, ta, DEMO_COURSE_ID, {
      weights: [{ category: "assignment", weight: 50, expectedVersion: 1 }],
      reason: "助教嘗試改權重", idempotencyKey: "weights-ta",
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN", status: 403 }));
    expect(() => updateCourseCategoryWeights(repo, teacher, DEMO_COURSE_ID, {
      weights: [{ category: "assignment", weight: 50, expectedVersion: 0 }],
      reason: "版本測試", idempotencyKey: "weights-stale",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT" }));
    repo.saveCourse({ ...repo.findCourse(DEMO_COURSE_ID)!, isLocked: true,
      lockedAt: "2026-07-16T08:00:00.000Z", lockedBy: teacher.id });
    expect(() => updateCourseCategoryWeights(repo, teacher, DEMO_COURSE_ID, {
      weights: [{ category: "assignment", weight: 50, expectedVersion: 1 }],
      reason: "鎖定測試", idempotencyKey: "weights-locked",
    })).toThrowError(expect.objectContaining({ code: "COURSE_LOCKED" }));
  });
});
