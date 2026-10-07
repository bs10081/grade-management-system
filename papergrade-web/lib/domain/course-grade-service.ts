import { createHash, randomUUID } from "node:crypto";
import { requireStaff, requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import { isLeaveBypassed, resolveEffectiveGrade } from "./academic-policy-service";
import { errors } from "./errors";
import {
  GRADE_CATEGORIES,
  type Assessment,
  type CourseCategoryWeight,
  type GradeCategory,
  type User,
} from "./types";

const CATEGORY_LABELS: Record<GradeCategory, string> = {
  interaction: "課堂互動",
  worksheet: "學習單",
  assignment: "作業",
  midterm: "期中考",
  final: "期末考",
  workshop: "Workshop",
};

const EXAM_CATEGORIES = new Set<GradeCategory>(["midterm", "final", "workshop"]);

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function isGradeCategory(value: string): value is GradeCategory {
  return (GRADE_CATEGORIES as readonly string[]).includes(value);
}

function primaryAssessments(repo: Repository, courseId: string, category: GradeCategory): Assessment[] {
  return repo.state().assessments
    .filter((item) => item.courseId === courseId && item.category === category && !item.makeupForAssessmentId)
    .slice().sort((a, b) => a.id.localeCompare(b.id));
}

function assessmentCategory(
  repo: Repository,
  studentUserId: string,
  courseId: string,
  category: GradeCategory,
) {
  const assessments = primaryAssessments(repo, courseId, category);
  if (assessments.length === 0) {
    return { score: null, itemCount: 0, denominator: 0, missingCount: 0, bypassedCount: 0, rawExamBelow60: [] as string[] };
  }

  let numerator = 0;
  let denominator = 0;
  let missingCount = 0;
  let bypassedCount = 0;
  const rawExamBelow60: string[] = [];

  for (const assessment of assessments) {
    const direct = repo.findGrade(studentUserId, assessment.id);
    const explicitlyBypassed = direct?.status === "excused" || direct?.status === "void";
    if (isLeaveBypassed(repo, studentUserId, assessment) || explicitlyBypassed) {
      bypassedCount += 1;
      continue;
    }
    denominator += assessment.weight;
    const resolved = resolveEffectiveGrade(repo, studentUserId, assessment.id);
    const effective = resolved.effective;
    const status = effective?.grade.status;
    const earned = status === "normal" || status === "late"
      ? ((effective?.score ?? 0) / (effective?.assessment.maxScore ?? assessment.maxScore)) * 100
      : 0;
    numerator += earned * assessment.weight;
    if (!effective || status === "missing" || status === "absent") missingCount += 1;
    if (EXAM_CATEGORIES.has(category) && effective &&
        (status === "normal" || status === "late") && effective.score < 60) {
      rawExamBelow60.push(assessment.title);
    }
  }

  return {
    score: denominator > 0 ? numerator / denominator : null,
    itemCount: assessments.length,
    denominator,
    missingCount,
    bypassedCount,
    rawExamBelow60,
  };
}

export function calculateStudentCourseGrade(
  repo: Repository,
  courseId: string,
  studentUserId: string,
) {
  const course = repo.findCourse(courseId);
  const student = repo.findUser(studentUserId);
  if (!course || !student || student.role !== "student" || !course.memberIds.includes(student.id)) {
    throw errors.notFound("學生課程成績");
  }
  const weightMap = new Map(
    repo.state().categoryWeights.filter((item) => item.courseId === courseId)
      .map((item) => [item.category, item] as const),
  );
  const courseHasInteractions = repo.state().interactionRecords.some((item) => item.courseId === courseId);

  let weightedTotal = 0;
  let totalWeight = 0;
  let missingCount = 0;
  let bypassedCount = 0;
  const rawExamBelow60: string[] = [];

  const categories = GRADE_CATEGORIES.map((category) => {
    const configured = weightMap.get(category);
    let detail;
    if (category === "interaction") {
      const records = repo.state().interactionRecords.filter((item) =>
        item.courseId === courseId && item.studentUserId === studentUserId);
      detail = {
        score: courseHasInteractions ? records.reduce((sum, item) => sum + item.score, 0) : null,
        itemCount: records.length,
        denominator: records.length,
        missingCount: 0,
        bypassedCount: 0,
        rawExamBelow60: [] as string[],
      };
    } else {
      detail = assessmentCategory(repo, studentUserId, courseId, category);
    }
    const weight = configured?.weight ?? 0;
    if (detail.score != null) {
      weightedTotal += detail.score * weight;
      totalWeight += weight;
    }
    missingCount += detail.missingCount;
    bypassedCount += detail.bypassedCount;
    rawExamBelow60.push(...detail.rawExamBelow60);
    return {
      category,
      label: CATEGORY_LABELS[category],
      score: detail.score == null ? null : round(detail.score),
      exactScore: detail.score,
      weight,
      weightVersion: configured?.version ?? 0,
      itemCount: detail.itemCount,
      itemWeightDenominator: detail.denominator,
      missingCount: detail.missingCount,
      bypassedCount: detail.bypassedCount,
    };
  });

  return {
    student: { id: student.id, displayName: student.displayName, studentId: student.studentId },
    categories,
    overall: totalWeight > 0 ? round(weightedTotal / totalWeight) : null,
    overallExact: totalWeight > 0 ? weightedTotal / totalWeight : null,
    totalWeight: round(totalWeight),
    missingCount,
    bypassedCount,
    rawExamBelow60,
    formula: "sum(category_score * configured_weight) / sum(present_category_weight)",
  };
}

function courseForMember(repo: Repository, actor: User, courseId: string) {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}

function teacherCourse(repo: Repository, actor: User, courseId: string) {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}


export function getCourseGradeConfiguration(repo: Repository, actor: User, courseId: string) {
  const course = courseForMember(repo, actor, courseId);
  const configured = new Map(repo.state().categoryWeights
    .filter((item) => item.courseId === course.id).map((item) => [item.category, item] as const));
  const weights = GRADE_CATEGORIES.map((category) => {
    const item = configured.get(category);
    return {
      id: item?.id ?? null,
      category,
      label: CATEGORY_LABELS[category],
      weight: item?.weight ?? 0,
      version: item?.version ?? 0,
      updatedAt: item?.updatedAt ?? null,
      updatedBy: item?.updatedBy ?? null,
    };
  });
  return {
    course: { id: course.id, name: course.name, term: course.term, isLocked: course.isLocked },
    weights,
    configuredWeightTotal: round(weights.reduce((sum, item) => sum + item.weight, 0)),
    normalizationRule: "不強制合計為 100；只以實際有成績類別的權重總和作分母。",
  };
}

export function updateCourseCategoryWeights(
  repo: Repository,
  actor: User,
  courseId: string,
  input: {
    weights: { category: string; weight: number; expectedVersion: number }[];
    reason: string;
    idempotencyKey: string;
  },
) {
  const course = teacherCourse(repo, actor, courseId);
  const reason = input.reason.trim();
  if (reason.length < 3) throw errors.validation("權重變更原因至少需要 3 個字。");
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id });
  if (input.weights.length === 0) throw errors.validation("至少需要提供一個類別權重。");
  const unique = new Set(input.weights.map((item) => item.category));
  if (unique.size !== input.weights.length) throw errors.validation("同一類別不可重複設定。");
  for (const item of input.weights) {
    if (!isGradeCategory(item.category)) throw errors.validation(`不支援的成績類別：${item.category}`);
    if (!Number.isFinite(item.weight) || item.weight < 0 || item.weight > 100) {
      throw errors.validation("類別權重必須介於 0 到 100。");
    }
    if (!Number.isInteger(item.expectedVersion) || item.expectedVersion < 0) {
      throw errors.validation("權重版本必須是大於等於 0 的整數。");
    }
  }

  const normalized = input.weights.slice().sort((a, b) => a.category.localeCompare(b.category));
  const scope = `${actor.id}:${course.id}:category-weights`;
  const fingerprint = createHash("sha256").update(JSON.stringify({ normalized, reason })).digest("hex");
  const prior = repo.findIdempotency<ReturnType<typeof getCourseGradeConfiguration>>(scope, input.idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    return { ...prior.response, idempotentReplay: true };
  }

  const now = new Date().toISOString();
  for (const proposed of normalized) {
    const category = proposed.category as GradeCategory;
    const existing = repo.state().categoryWeights.find((item) =>
      item.courseId === course.id && item.category === category);
    const currentVersion = existing?.version ?? 0;
    if (currentVersion !== proposed.expectedVersion) {
      throw errors.versionConflict({ entity: "category_weight", category, current_version: currentVersion });
    }
    const updated: CourseCategoryWeight = {
      id: existing?.id ?? randomUUID(),
      courseId: course.id,
      category,
      weight: proposed.weight,
      version: currentVersion + 1,
      updatedBy: actor.id,
      updatedAt: now,
    };
    repo.saveCategoryWeight(updated);
    repo.appendAudit({
      id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
      action: "course.category_weight_updated", targetType: "category_weight", targetId: updated.id,
      oldValue: existing ? { category, weight: existing.weight, version: existing.version } : null,
      newValue: { category, weight: updated.weight, version: updated.version },
      note: reason, createdAt: now,
    });
  }
  const response = getCourseGradeConfiguration(repo, actor, course.id);
  repo.saveIdempotency({ scope, key: input.idempotencyKey, fingerprint, response });
  return { ...response, idempotentReplay: false };
}
