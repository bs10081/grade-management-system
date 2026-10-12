import type { DatabaseState } from "@/lib/domain/types";
import { tokenFromBody } from "@/lib/domain/token";

export const DEMO_COURSE_ID = "course-management-2026";

const students = [
  { id: "user-amy", displayName: "林安妤", studentId: "113213001" },
  { id: "user-ben", displayName: "陳柏宇", studentId: "113213002" },
  { id: "user-cara", displayName: "王佳穎", studentId: "113213003" },
  { id: "user-david", displayName: "黃大維", studentId: "113213004" },
] as const;

const paperSeeds = [
  ["user-amy", "assessment-hw1", "7K9M3QW2XA"],
  ["user-ben", "assessment-hw1", "M4R8YC6TQP"],
  ["user-cara", "assessment-hw1", "H7W3NZ8KDM"],
  ["user-david", "assessment-hw1", "Q5X9CV2JRL"],
  ["user-amy", "assessment-quiz1", "B8T4MK7WQH"],
  ["user-ben", "assessment-quiz1", "N3Y7RC9KXF"],
  ["user-cara", "assessment-quiz1", "V6H2QP8MZT"],
  ["user-david", "assessment-quiz1", "C9W5JN3RKB"],
] as const;

export function makeSeedState(): DatabaseState {
  const now = "2026-07-16T08:00:00.000Z";
  return {
    users: [
      ...students.map((student) => ({ ...student, role: "student" as const })),
      { id: "user-ta", displayName: "助教明哲", role: "assistant" },
      { id: "user-teacher", displayName: "簡老師", role: "teacher" },
    ],
    courses: [
      {
        id: DEMO_COURSE_ID,
        name: "管理學",
        term: "114-2",
        timezone: "Asia/Taipei",
        memberIds: [...students.map((student) => student.id), "user-ta", "user-teacher"],
        gradeLockOnSave: false,
        gradeChangeApprovalThreshold: null,
        isLocked: false,
        policyVersion: 1,
      },
    ],
    assessments: [
      {
        id: "assessment-hw1",
        courseId: DEMO_COURSE_ID,
        code: "MG-HW1",
        title: "作業一：管理者角色",
        category: "assignment",
        maxScore: 10,
        weight: 30,
        riskThreshold: 6,
        lessonDate: "2026-07-10",
        resultsState: "published",
        resultsPublishedAt: now,
        resultsPublishedBy: "user-teacher",
        publicationVersion: 1,
      },
      {
        id: "assessment-quiz1",
        courseId: DEMO_COURSE_ID,
        code: "MG-QZ1",
        title: "隨堂測驗一",
        category: "worksheet",
        maxScore: 20,
        weight: 20,
        riskThreshold: 12,
        resultsState: "published",
        resultsPublishedAt: now,
        resultsPublishedBy: "user-teacher",
        publicationVersion: 1,
      },
    ],
    papers: paperSeeds.map(([studentUserId, assessmentId, tokenBody], index) => ({
      id: `paper-${index + 1}`,
      token: tokenFromBody(tokenBody),
      studentUserId,
      courseId: DEMO_COURSE_ID,
      assessmentId,
      version: 1,
      status: "active" as const,
    })),
    grades: [
      { id: "grade-amy-hw", studentUserId: "user-amy", assessmentId: "assessment-hw1", score: 8, status: "normal", version: 1, updatedAt: now, updatedBy: "user-ta", locked: false },
      { id: "grade-amy-quiz", studentUserId: "user-amy", assessmentId: "assessment-quiz1", score: 16, status: "normal", version: 1, updatedAt: now, updatedBy: "user-ta", locked: false },
      { id: "grade-ben-hw", studentUserId: "user-ben", assessmentId: "assessment-hw1", score: 5, status: "normal", version: 1, updatedAt: now, updatedBy: "user-ta", locked: false },
      { id: "grade-ben-quiz", studentUserId: "user-ben", assessmentId: "assessment-quiz1", score: 9, status: "normal", version: 1, updatedAt: now, updatedBy: "user-ta", locked: false },
      { id: "grade-cara-hw", studentUserId: "user-cara", assessmentId: "assessment-hw1", score: 9, status: "normal", version: 1, updatedAt: now, updatedBy: "user-ta", locked: false },
    ],
    templates: [
      {
        id: "template-weekly-quiz",
        courseId: DEMO_COURSE_ID,
        name: "每週 10 分作業",
        description: "適用於兩階段掃描登分的標準 10 分作業。",
        assessmentTitle: "第 N 週作業",
        category: "assignment",
        maxScore: 10,
        weight: 10,
        riskThreshold: 6,
        version: 1,
        createdBy: "user-teacher",
      },
    ],
    auditEvents: [],
    scanEvents: [],
    discrepancyReports: [],
    gradeChangeRequests: [],
    attendanceRecords: [],
    interactionRecords: [],
    bonusRecords: [],
    categoryWeights: [
      {
        id: "weight-management-assignment", courseId: DEMO_COURSE_ID,
        category: "assignment", weight: 30, version: 1,
        updatedBy: "user-teacher", updatedAt: now,
      },
      {
        id: "weight-management-worksheet", courseId: DEMO_COURSE_ID,
        category: "worksheet", weight: 20, version: 1,
        updatedBy: "user-teacher", updatedAt: now,
      },
    ],
    exportSnapshots: [],
    groups: [],
    groupMembers: [],
    idempotency: [],
  };
}
