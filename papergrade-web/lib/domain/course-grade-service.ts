import { createHash, randomUUID } from "node:crypto";
import { requireStaff, requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import { isLeaveBypassed, resolveEffectiveGrade } from "./academic-policy-service";
import { activeBonusesForStudent } from "./bonus-service";
import { errors } from "./errors";
import { fromTicks, toTicks } from "./decimal";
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
  bonusTicksByAssessment: Map<string, number>,
  bonusIdsByAssessment: Map<string, string[]>,
  ledger: BonusLedger,
) {
  const assessments = primaryAssessments(repo, courseId, category);
  if (assessments.length === 0) {
    return { score: null, bonusScore: 0, itemCount: 0, denominator: 0, missingCount: 0, bypassedCount: 0, rawExamBelow60: [] as string[] };
  }

  let numerator = 0;
  let bonusNumerator = 0;
  let denominator = 0;
  let missingCount = 0;
  let bypassedCount = 0;
  const rawExamBelow60: string[] = [];

  for (const assessment of assessments) {
    const direct = repo.findGrade(studentUserId, assessment.id);
    const explicitlyBypassed = direct?.status === "excused" || direct?.status === "void";
    if (isLeaveBypassed(repo, studentUserId, assessment) || explicitlyBypassed) {
      bypassedCount += 1;
      // 加分不得讓 excused／void／請假免計失效：該評量的加分一律不採計。
      markAssessmentBonuses(ledger, assessment.id, bonusTicksByAssessment, bonusIdsByAssessment, "excused");
      continue;
    }
    denominator += assessment.weight;
    const resolved = resolveEffectiveGrade(repo, studentUserId, assessment.id);
    const effective = resolved.effective;
    const status = effective?.grade.status;
    const scored = status === "normal" || status === "late";
    const bonusTicks = bonusTicksByAssessment.get(assessment.id) ?? 0;
    if (bonusTicks > 0) {
      if (scored) {
        ledger.countedTicks += bonusTicks;
        ledger.byCategory.set(category, (ledger.byCategory.get(category) ?? 0) + bonusTicks);
      } else {
        markAssessmentBonuses(ledger, assessment.id, bonusTicksByAssessment, bonusIdsByAssessment, "pending");
      }
    }
    const baseScore = scored ? (effective?.score ?? 0) : 0;
    const earnedScore = scored ? fromTicks(toTicks(baseScore) + bonusTicks) : 0;
    const maxScore = effective?.assessment.maxScore ?? assessment.maxScore;
    const earned = scored ? (earnedScore / maxScore) * 100 : 0;
    numerator += earned * assessment.weight;
    if (scored && bonusTicks > 0) {
      bonusNumerator += (earned - (baseScore / maxScore) * 100) * assessment.weight;
    }
    if (!effective || status === "missing" || status === "absent") missingCount += 1;
    if (EXAM_CATEGORIES.has(category) && effective &&
        (status === "normal" || status === "late") && effective.score < 60) {
      rawExamBelow60.push(assessment.title);
    }
  }

  return {
    score: denominator > 0 ? numerator / denominator : null,
    bonusScore: denominator > 0 ? bonusNumerator / denominator : 0,
    itemCount: assessments.length,
    denominator,
    missingCount,
    bypassedCount,
    rawExamBelow60,
  };
}

/**
 * 加分帳本在計算過程中的歸集：已採計、待採計（原始成績未登分／缺席）、
 * 以及免計（excused／void／請假）。三種都要回傳給 UI，不能靜默吞掉。
 */
interface BonusLedger {
  countedTicks: number;
  byCategory: Map<GradeCategory, number>;
  notCounted: { assessmentId: string; bonusIds: string[]; state: "pending" | "excused" }[];
}

function markAssessmentBonuses(
  ledger: BonusLedger,
  primaryAssessmentId: string,
  bonusTicksByAssessment: Map<string, number>,
  bonusIdsByAssessment: Map<string, string[]>,
  state: "pending" | "excused",
) {
  if ((bonusTicksByAssessment.get(primaryAssessmentId) ?? 0) > 0) {
    ledger.notCounted.push({
      assessmentId: primaryAssessmentId,
      bonusIds: bonusIdsByAssessment.get(primaryAssessmentId) ?? [],
      state,
    });
  }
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

  // 加分帳本先按「主考評量」歸集成整數刻度，避免 0.1 連加漂移；
  // 補考／重考的加分歸到它的主考（resolveEffectiveGrade 也是這樣選有效成績）。
  const bonuses = activeBonusesForStudent(repo, courseId, studentUserId);
  const bonusTicksByAssessment = new Map<string, number>();
  const bonusIdsByAssessment = new Map<string, string[]>();
  let interactionTicks = 0;
  let semesterTicks = 0;
  for (const bonus of bonuses) {
    if (bonus.target === "interaction") {
      interactionTicks += toTicks(bonus.pointsSystem);
    } else if (bonus.target === "semester") {
      semesterTicks += toTicks(bonus.pointsSystem);
    } else if (bonus.assessmentId) {
      const target = repo.findAssessment(bonus.assessmentId);
      const primaryId = target?.makeupForAssessmentId ?? bonus.assessmentId;
      bonusTicksByAssessment.set(primaryId, (bonusTicksByAssessment.get(primaryId) ?? 0) + toTicks(bonus.pointsSystem));
      bonusIdsByAssessment.set(primaryId, [...(bonusIdsByAssessment.get(primaryId) ?? []), bonus.id]);
    }
  }
  const ledger: BonusLedger = { countedTicks: 0, byCategory: new Map(), notCounted: [] };

  const courseHasInteractions =
    repo.state().interactionRecords.some((item) => item.courseId === courseId) || interactionTicks > 0;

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
      const baseTicks = records.reduce((sum, item) => sum + toTicks(item.score), 0);
      if (interactionTicks > 0) {
        ledger.countedTicks += interactionTicks;
        ledger.byCategory.set(category, (ledger.byCategory.get(category) ?? 0) + interactionTicks);
      }
      detail = {
        score: courseHasInteractions ? fromTicks(baseTicks + interactionTicks) : null,
        bonusScore: courseHasInteractions ? fromTicks(interactionTicks) : 0,
        itemCount: records.length,
        denominator: records.length,
        missingCount: 0,
        bypassedCount: 0,
        rawExamBelow60: [] as string[],
      };
    } else {
      detail = assessmentCategory(repo, studentUserId, courseId, category, bonusTicksByAssessment, bonusIdsByAssessment, ledger);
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
      bonusScore: detail.score == null ? null : round(detail.bonusScore),
      weight,
      weightVersion: configured?.version ?? 0,
      itemCount: detail.itemCount,
      itemWeightDenominator: detail.denominator,
      missingCount: detail.missingCount,
      bypassedCount: detail.bypassedCount,
    };
  });

  const baseExact = totalWeight > 0 ? weightedTotal / totalWeight : null;
  // 學期加分在加權結果算完之後直接加：+1 就是學期總分 +1。
  // 目前沒有任何可採計類別時，學期加分先記著但標示待採計，不憑空造出總分。
  const semesterCounted = baseExact != null && semesterTicks > 0;
  if (semesterCounted) ledger.countedTicks += semesterTicks;
  const exactBeforeCap = baseExact == null ? null : baseExact + (semesterCounted ? fromTicks(semesterTicks) : 0);
  const capped = exactBeforeCap != null && exactBeforeCap > 100;
  const exactTotal = exactBeforeCap == null ? null : Math.min(100, exactBeforeCap);

  return {
    student: { id: student.id, displayName: student.displayName, studentId: student.studentId },
    categories,
    overall: exactTotal == null ? null : round(exactTotal),
    overallExact: exactTotal == null ? null : exactTotal,
    overallBeforeCap: exactBeforeCap == null ? null : round(exactBeforeCap),
    overallExactBeforeCap: exactBeforeCap,
    capped,
    bonusSummary: {
      total: fromTicks(ledger.countedTicks),
      semester: semesterCounted ? fromTicks(semesterTicks) : 0,
      interaction: fromTicks(interactionTicks),
      assessment: fromTicks(ledger.countedTicks - (semesterCounted ? semesterTicks : 0) - interactionTicks),
      byCategory: GRADE_CATEGORIES
        .filter((category) => (ledger.byCategory.get(category) ?? 0) > 0)
        .map((category) => ({ category, label: CATEGORY_LABELS[category], points: fromTicks(ledger.byCategory.get(category) ?? 0) })),
      notCounted: ledger.notCounted,
      recorded: bonuses.length,
    },
    totalWeight: round(totalWeight),
    missingCount,
    bypassedCount,
    rawExamBelow60,
    formula: "sum(category_score * configured_weight) / sum(present_category_weight) + semester_bonuses，最後封頂 100",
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
