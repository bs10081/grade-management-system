import type { Repository } from "@/lib/repository/repository";
import type { User } from "./types";
import { requireStaff } from "@/lib/auth";
import { errors } from "./errors";
import { scoreScale } from "./scale";

export type GradingRowStatus = "graded" | "missing" | "locked";

/**
 * 助教／老師登分清單：某一場評量的全部紙本與現況成績。
 *
 * 這是手機「單」頁與桌面「登分清單」的資料來源。既有 `/api/teacher/dashboard`
 * 是學生風險視角（依加權成績），不是「這場學習單還剩誰沒登」的視角，所以分開。
 *
 * 只統計 `active` 紙本：作廢／被取代的紙本不進清單（它們由 `/api/papers/[paperId]`
 * 的生命週期操作管理），但會回報數量，讓 TA 知道這場有補印過。
 */
export function getGradingList(repo: Repository, actor: User, courseId: string, assessmentId?: string) {
  requireStaff(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");

  const state = repo.state();
  const assessments = state.assessments
    .filter((assessment) => assessment.courseId === courseId)
    .sort((a, b) => (a.assessmentDate ?? a.id).localeCompare(b.assessmentDate ?? b.id));

  const papers = state.papers.filter((paper) => paper.courseId === courseId);
  const students = new Map(state.users.map((user) => [user.id, user]));

  const summaryFor = (id: string) => {
    const active = papers.filter((paper) => paper.assessmentId === id && paper.status === "active");
    const grades = active.map((paper) => repo.findGrade(paper.studentUserId, id));
    const graded = grades.filter((grade) => grade?.score != null).length;
    return {
      paperCount: active.length,
      gradedCount: graded,
      missingCount: active.length - graded,
      lockedCount: grades.filter((grade) => grade?.locked).length,
      revokedCount: papers.filter((paper) => paper.assessmentId === id && paper.status === "revoked").length,
      supersededCount: papers.filter((paper) => paper.assessmentId === id && paper.status === "superseded").length,
    };
  };

  const list = assessments.map((assessment) => ({
    id: assessment.id,
    code: assessment.code ?? null,
    title: assessment.title,
    category: assessment.category,
    maxScore: assessment.maxScore,
    paperMaxScore: scoreScale(assessment).paperMaxScore,
    weight: assessment.weight,
    assessmentDate: assessment.assessmentDate ?? assessment.lessonDate ?? null,
    resultsState: assessment.resultsState,
    ...summaryFor(assessment.id),
  }));

  // 選中的評量：明示指定的優先，否則取第一場「有紙本且尚未登完」的評量。
  const requested = assessmentId ? assessments.find((assessment) => assessment.id === assessmentId) : undefined;
  if (assessmentId && !requested) throw errors.notFound("評量");
  const selected = requested
    ?? assessments.find((assessment) => summaryFor(assessment.id).paperCount > 0 && summaryFor(assessment.id).missingCount > 0)
    ?? assessments.find((assessment) => summaryFor(assessment.id).paperCount > 0)
    ?? assessments[0];

  const rows = selected
    ? papers
        .filter((paper) => paper.assessmentId === selected.id && paper.status === "active")
        .map((paper) => {
          const grade = repo.findGrade(paper.studentUserId, selected.id);
          const student = students.get(paper.studentUserId);
          const rowStatus: GradingRowStatus = grade?.locked ? "locked" : grade?.score != null ? "graded" : "missing";
          return {
            paperId: paper.id,
            token: paper.token,
            paperVersion: paper.version,
            student: {
              id: paper.studentUserId,
              displayName: student?.displayName ?? "未知",
              studentId: student?.studentId ?? null,
            },
            grade: grade
              ? { score: grade.score, status: grade.status, version: grade.version, locked: grade.locked, updatedAt: grade.updatedAt }
              : null,
            rowStatus,
          };
        })
        // 缺登置頂：TA 的下一個動作永遠是「還沒登的那一份」。
        .sort((a, b) => {
          const rank = { missing: 0, graded: 1, locked: 2 };
          return rank[a.rowStatus] - rank[b.rowStatus] || a.student.displayName.localeCompare(b.student.displayName);
        })
    : [];

  return {
    course: { id: course.id, name: course.name, term: course.term },
    assessments: list,
    selectedAssessmentId: selected?.id ?? null,
    selected: selected
      ? {
          id: selected.id,
          code: selected.code ?? null,
          title: selected.title,
          category: selected.category,
          maxScore: selected.maxScore,
          paperMaxScore: scoreScale(selected).paperMaxScore,
          resultsState: selected.resultsState,
          resultsPublished: selected.resultsState === "published",
          ...summaryFor(selected.id),
        }
      : null,
    rows,
  };
}
