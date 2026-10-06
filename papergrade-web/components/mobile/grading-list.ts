import { apiFetch } from "@/lib/client-api";

/**
 * 手機登分清單的資料模型（`/m/list` 與 `/m/pack` 共用）。
 *
 * 伺服器是唯一真相來源：清單、進度、匯出全部來自 `/api/staff/grading-list`，
 * 不讀 `localStorage`（手機端只存掃描設定）。
 */
export type GradingRow = {
  paperId: string;
  token: string;
  paperVersion: number;
  student: { id: string; displayName: string; studentId: string };
  grade: { score: number; status: string; version: number; locked: boolean; updatedAt: string } | null;
  rowStatus: "graded" | "missing" | "locked";
};

export type GradingAssessment = {
  id: string;
  code: string | null;
  title: string;
  category: string;
  maxScore: number;
  paperMaxScore: number;
  assessmentDate: string | null;
  resultsState: string;
  paperCount: number;
  gradedCount: number;
  missingCount: number;
  lockedCount: number;
  revokedCount: number;
  supersededCount: number;
};

export type GradingList = {
  course: { id: string; name: string; term: string };
  assessments: GradingAssessment[];
  selectedAssessmentId: string | null;
  selected: GradingAssessment | null;
  rows: GradingRow[];
};

export type Course = { id: string; name: string; term: string; role: string };

export async function loadCourses(): Promise<Course[]> {
  return apiFetch<Course[]>("/api/courses");
}

export async function loadGradingList(courseId: string, assessmentId?: string | null): Promise<GradingList> {
  const query = new URLSearchParams({ courseId });
  if (assessmentId) query.set("assessmentId", assessmentId);
  return apiFetch<GradingList>(`/api/staff/grading-list?${query.toString()}`);
}

/**
 * 匯出欄位對齊 `scripts/import_la_grades.py` 讀取的 CSV 形態。
 *
 * 分數用**紙本尺度**：`import_la_grades.py` 的滿分來自 `papergrade-session_*.json`
 * （印在紙上的 10 分），它會以 `0–maxScore` 驗證 CSV 的 `score`。系統成績是 100 分制，
 * 直接匯出會被擋（80 > 10），所以這裡先換算回紙本尺度，讓 CSV 和紙、和 session 一致。
 */
export function gradesCsv(rows: GradingRow[], assessment: GradingAssessment): string {
  const header = ["student_no", "student_name", "assessment_code", "token", "score", "max_score", "status", "version", "row_status"];
  const escape = (value: string | number | null) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const paperMax = assessment.paperMaxScore ?? assessment.maxScore;
  const toPaper = (systemScore: number) => systemScore * (paperMax / assessment.maxScore);
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push([
      row.student.studentId,
      row.student.displayName,
      // import_la_grades.py 的契約是 assessment_code == session.code，
      // 所以這裡必須是人類可讀代碼（LA-W05），不是 UUID。
      assessment.code ?? assessment.id,
      row.token,
      row.grade?.score == null ? "" : toPaper(row.grade.score),
      paperMax,
      row.grade?.status ?? "",
      row.grade?.version ?? "",
      row.rowStatus,
    ].map(escape).join(","));
  }
  // BOM：Excel 讀 UTF-8 中文姓名才不會亂碼。
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
