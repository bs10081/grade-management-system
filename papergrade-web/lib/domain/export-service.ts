import { createHash, randomUUID } from "node:crypto";
import { requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import { calculateStudentCourseGrade } from "./course-grade-service";
import { errors } from "./errors";
import { GRADE_CATEGORIES, type User } from "./types";

const CATEGORY_LABELS = {
  interaction: "課堂互動",
  worksheet: "學習單",
  assignment: "作業",
  midterm: "期中考",
  final: "期末考",
  workshop: "Workshop",
} as const;

function csvCell(value: unknown): string {
  if (value == null) return "";
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}

function teacherCourse(repo: Repository, actor: User, courseId: string) {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return course;
}

export function createCourseGradeExport(
  repo: Repository,
  actor: User,
  courseId: string,
  now = new Date(),
) {
  const course = teacherCourse(repo, actor, courseId);
  const students = course.memberIds.map((id) => repo.findUser(id))
    .filter((user): user is User => user?.role === "student")
    .slice().sort((a, b) => (a.studentId ?? "").localeCompare(b.studentId ?? "") || a.id.localeCompare(b.id));
  const calculated = students.map((student) => calculateStudentCourseGrade(repo, course.id, student.id));
  const headers = [
    "學號", "姓名",
    ...GRADE_CATEGORIES.map((category) => `${CATEGORY_LABELS[category]}（%）`),
    "目前總成績（%）", "採計類別權重分母", "缺漏筆數", "請假／免計筆數", "原始考試低於 60 分",
  ];
  const rows = calculated.map((item) => {
    const byCategory = new Map(item.categories.map((category) => [category.category, category] as const));
    return [
      item.student.studentId ?? item.student.id,
      item.student.displayName,
      ...GRADE_CATEGORIES.map((category) => byCategory.get(category)?.score ?? null),
      item.overall,
      item.totalWeight,
      item.missingCount,
      item.bypassedCount,
      item.rawExamBelow60.join("；"),
    ];
  });
  // UTF-8 BOM keeps Traditional Chinese intact in Excel while remaining standards-compatible CSV.
  const content = `\ufeff${[csvRow(headers), ...rows.map(csvRow)].join("\r\n")}\r\n`;
  const checksum = createHash("sha256").update(content, "utf8").digest("hex");
  const createdAt = now.toISOString();
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: course.timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now).replaceAll("-", "");
  const snapshot = {
    id: randomUUID(),
    courseId: course.id,
    createdBy: actor.id,
    format: "csv" as const,
    checksum,
    rowCount: rows.length,
    parameters: {
      formula: "sum(category_score * configured_weight) / sum(present_category_weight)",
      categoryWeights: repo.state().categoryWeights.filter((item) => item.courseId === course.id)
        .slice().sort((a, b) => a.category.localeCompare(b.category))
        .map((item) => ({ category: item.category, weight: item.weight, version: item.version })),
      assessmentVersions: repo.state().assessments.filter((item) => item.courseId === course.id)
        .slice().sort((a, b) => a.id.localeCompare(b.id))
        .map((item) => ({ id: item.id, publicationVersion: item.publicationVersion })),
      gradeVersions: repo.state().grades.filter((grade) => {
        const assessment = repo.findAssessment(grade.assessmentId);
        return assessment?.courseId === course.id;
      }).slice().sort((a, b) => a.id.localeCompare(b.id))
        .map((grade) => ({ id: grade.id, version: grade.version })),
    },
    createdAt,
  };
  repo.saveExportSnapshot(snapshot);
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "course.grades_exported", targetType: "export", targetId: snapshot.id,
    oldValue: null,
    newValue: { format: snapshot.format, checksum, rowCount: snapshot.rowCount, parameters: snapshot.parameters },
    note: "教師建立 UTF-8 CSV 成績匯出快照。", createdAt,
  });
  return {
    content,
    filename: `papergrade-${course.term}-${course.name}-${date}.csv`,
    contentType: "text/csv; charset=utf-8",
    snapshot,
  };
}
