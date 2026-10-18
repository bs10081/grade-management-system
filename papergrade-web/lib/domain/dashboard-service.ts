import type { Repository } from "@/lib/repository/repository";
import type { User } from "./types";
import { requireStaff } from "@/lib/auth";
import { errors } from "./errors";
import { resolveEffectiveGrade } from "./academic-policy-service";
import { calculateStudentCourseGrade } from "./course-grade-service";
import { attendanceSummaryForStudent } from "./attendance-service";

export function getTeacherDashboard(repo: Repository, actor: User, courseId: string) {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  const assessments = repo.state().assessments.filter((item) => item.courseId === courseId && !item.makeupForAssessmentId);
  const students = repo.state().users.filter((item) => item.role === "student" && course.memberIds.includes(item.id));
  const openDiscrepancies = repo.state().discrepancyReports.filter((item) => item.courseId === courseId && item.status === "open");
  const pendingGradeChanges = repo.state().gradeChangeRequests.filter((item) => item.courseId === courseId && item.status === "pending");

  const rows = students.map((student) => {
    const calculated = calculateStudentCourseGrade(repo, course.id, student.id);
    const belowThresholdTitles: string[] = [];
    const results = assessments.map((assessment) => {
      const resolved = resolveEffectiveGrade(repo, student.id, assessment.id);
      if (resolved.bypassed) {
        return {
          assessmentId: assessment.id, title: assessment.title, score: null,
          maxScore: assessment.maxScore, state: "excused" as const, source: "leave" as const,
        };
      }
      const grade = resolved.effective?.grade;
      const effectiveScore = resolved.effective?.score ?? null;
      if ((grade?.status === "normal" || grade?.status === "late") &&
          (effectiveScore ?? 0) < assessment.riskThreshold) belowThresholdTitles.push(assessment.title);
      return {
        assessmentId: assessment.id,
        title: assessment.title,
        score: effectiveScore,
        maxScore: assessment.maxScore,
        state: grade?.status ?? "missing",
        source: resolved.source,
      };
    });
    const overall = calculated.overall;
    const missingCount = calculated.missingCount;
    const bypassedCount = calculated.bypassedCount;
    const rawExamWarnings = calculated.rawExamBelow60.filter((title) => !belowThresholdTitles.includes(title));
    const academicWarningCount = new Set([...belowThresholdTitles, ...calculated.rawExamBelow60]).size;
    const discrepancyCount = openDiscrepancies.filter((item) => item.studentUserId === student.id).length;
    const risk: "critical" | "watch" | "on_track" = overall == null || overall < 60 || missingCount >= 2 || academicWarningCount >= 2
      ? "critical"
      : overall < 70 || missingCount === 1 || academicWarningCount === 1
        ? "watch"
        : "on_track";
    const reasons = [
      ...(overall != null && overall < 60 ? [`目前加權成績 ${overall}% 低於 60%`] : []),
      ...(missingCount ? [`尚缺 ${missingCount} 筆成績`] : []),
      ...(overall != null && overall >= 60 && overall < 70 ? ["接近預警門檻"] : []),
      ...(belowThresholdTitles.length ? [`${belowThresholdTitles.join("、")}低於評量預警線`] : []),
      ...(rawExamWarnings.length ? [`${rawExamWarnings.join("、")}原始分數低於 60 分`] : []),
    ];
    return {
      student: { id: student.id, displayName: student.displayName, studentId: student.studentId },
      overall,
      overallBeforeCap: calculated.overallBeforeCap,
      capped: calculated.capped,
      bonusSummary: calculated.bonusSummary,
      attendance: attendanceSummaryForStudent(repo, course.id, student.id),
      missingCount,
      bypassedCount,
      discrepancyCount,
      dataIntegrityReasons: discrepancyCount ? [`有 ${discrepancyCount} 件成績差異待處理`] : [],
      belowThresholdCount: academicWarningCount,
      rawExamBelow60Count: calculated.rawExamBelow60.length,
      risk,
      reasons,
      results,
      categories: calculated.categories,
      totalWeight: calculated.totalWeight,
    };
  }).sort((a, b) => {
    const rank = { critical: 0, watch: 1, on_track: 2 };
    return rank[a.risk] - rank[b.risk] || (a.overall ?? -1) - (b.overall ?? -1);
  });

  return {
    course: { id: course.id, name: course.name, term: course.term },
    // 伺服器計算時間：Dashboard 自動刷新靠它判斷資料新舊，不能由客戶端自行填。
    calculatedAt: new Date().toISOString(),
    assessmentCount: assessments.length,
    formula: "分類內依評量權重平均；總成績以實際存在分類的權重總和為分母。",
    summary: {
      students: rows.length,
      critical: rows.filter((row) => row.risk === "critical").length,
      watch: rows.filter((row) => row.risk === "watch").length,
      onTrack: rows.filter((row) => row.risk === "on_track").length,
      openDiscrepancies: openDiscrepancies.length,
      pendingGradeChanges: pendingGradeChanges.length,
    },
    students: rows,
  };
}
