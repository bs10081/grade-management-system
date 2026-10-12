export type Role = "student" | "assistant" | "teacher";

export const GRADE_CATEGORIES = [
  "interaction", "worksheet", "assignment", "midterm", "final", "workshop",
] as const;

export type GradeCategory = (typeof GRADE_CATEGORIES)[number];

export interface User {
  id: string;
  displayName: string;
  role: Role;
  studentId?: string;
}

export interface Course {
  id: string;
  name: string;
  term: string;
  timezone: string;
  memberIds: string[];
  gradeLockOnSave: boolean;
  gradeChangeApprovalThreshold: number | null;
  isLocked: boolean;
  lockedAt?: string;
  lockedBy?: string;
  policyVersion: number;
}

export interface Assessment {
  id: string;
  courseId: string;
  /** 人類可讀評量代碼（例 LA-W05）；紙本與 CSV 以它識別評量。 */
  code?: string;
  title: string;
  category: string;
  maxScore: number;
  /** 紙本滿分；缺省＝紙本尺度等於 `maxScore`。登分輸入以紙本尺度驗證後換算入帳。 */
  paperMaxScore?: number;
  weight: number;
  riskThreshold: number;
  createdFromTemplateId?: string;
  lessonDate?: string;
  makeupForAssessmentId?: string;
  scorePolicy?: "replace" | "max" | "latest";
  assessmentDate?: string;
  resultsState: "draft" | "published";
  resultsPublishedAt?: string;
  resultsPublishedBy?: string;
  publicationVersion: number;
}

export interface Paper {
  id: string;
  token: string;
  studentUserId: string;
  courseId: string;
  assessmentId: string;
  version: number;
  status: "active" | "revoked" | "superseded";
  supersededByPaperId?: string;
  statusReason?: string;
  statusChangedAt?: string;
  statusChangedBy?: string;
}

export interface Grade {
  id: string;
  studentUserId: string;
  assessmentId: string;
  score: number | null;
  status: "normal" | "late" | "missing" | "absent" | "excused" | "void";
  version: number;
  updatedAt: string;
  updatedBy: string;
  locked: boolean;
  lockedAt?: string;
}

export type AttendanceStatus = "active" | "superseded" | "revoked";

export interface AttendanceRecord {
  id: string;
  courseId: string;
  studentUserId: string;
  date: string;
  recordType: "absent" | "late" | "leave";
  note: string;
  recordedBy: string;
  createdAt: string;
  /**
   * 有效狀態：同一（課程、學生、上課日期）只有一個 active 事件；
   * 更正／撤銷保留舊事件（superseded／revoked），不靜默刪除。
   * 缺省（既有資料）視為 active。
   */
  status?: AttendanceStatus;
  supersededBy?: string;
  changeReason?: string;
  changedAt?: string;
  changedBy?: string;
}

export type BonusTarget = "semester" | "assessment" | "interaction";

/**
 * 課堂加分帳本：獨立於 grade 與 interactionRecords。
 * 原始成績永不被加分覆蓋；加分可撤銷但紀錄保留（status=revoked）。
 * 指定評量以**紙本尺度**輸入，入帳時換算成系統尺度並保留兩者。
 */
export interface BonusRecord {
  id: string;
  courseId: string;
  studentUserId: string;
  date: string;
  target: BonusTarget;
  /** target=assessment 時必填；其他目標必須為空。 */
  assessmentId?: string;
  /** 使用者輸入的原始點數（指定評量＝紙本尺度；學期／互動＝系統尺度）。 */
  pointsPaper: number;
  /** 入帳時換算後的系統尺度點數（學期／互動與 pointsPaper 相同）。 */
  pointsSystem: number;
  /** 入帳當下的評量尺度快照，供 UI 重現換算，不受後續評量改尺度影響。 */
  paperMaxScore?: number;
  systemMaxScore?: number;
  reason: string;
  status: "active" | "revoked";
  recordedBy: string;
  createdAt: string;
  revokedBy?: string;
  revokedAt?: string;
  revokeReason?: string;
  version: number;
}

export interface InteractionRecord {
  id: string;
  courseId: string;
  studentUserId: string;
  date: string;
  score: number;
  note: string;
  recordedBy: string;
  createdAt: string;
}

export interface CourseCategoryWeight {
  id: string;
  courseId: string;
  category: GradeCategory;
  weight: number;
  version: number;
  updatedBy: string;
  updatedAt: string;
}

export interface ExportSnapshot {
  id: string;
  courseId: string;
  createdBy: string;
  format: "csv";
  checksum: string;
  rowCount: number;
  parameters: Record<string, unknown>;
  createdAt: string;
}

export interface StudentGroup {
  id: string;
  courseId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface StudentGroupMember {
  id: string;
  groupId: string;
  studentUserId: string;
  isAdjusted: boolean;
  joinedAt: string;
}

export interface GradeChangeRequest {
  id: string;
  gradeId: string;
  courseId: string;
  requestedBy: string;
  oldScore: number | null;
  oldStatus: Grade["status"];
  newScore: number | null;
  newStatus: Grade["status"];
  reason: string;
  requestType: "threshold_exceeded" | "locked_grade_edit";
  status: "pending" | "approved" | "rejected" | "cancelled" | "superseded";
  gradeVersion: number;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
}

export interface CourseTemplate {
  id: string;
  courseId: string;
  name: string;
  description: string;
  assessmentTitle: string;
  category: string;
  maxScore: number;
  /** 紙本滿分；套用範本時帶入評量，讓印出的紙和成績簿尺度對齊。 */
  paperMaxScore?: number;
  weight: number;
  riskThreshold: number;
  /** 上課日期（YYYY-MM-DD）；套用範本時帶入評量的 lessonDate。 */
  lessonDate?: string;
  version: number;
  createdBy: string;
}

export interface AuditEvent {
  id: string;
  courseId: string;
  actorId: string;
  actorName: string;
  action: string;
  targetType: "grade" | "paper" | "template" | "assessment" | "session" | "discrepancy" | "course" | "attendance" | "category_weight" | "export" | "migration" | "bonus";
  targetId: string;
  oldValue: unknown;
  newValue: unknown;
  note: string;
  createdAt: string;
}

export interface DiscrepancyReport {
  id: string;
  courseId: string;
  paperId: string;
  studentUserId: string;
  assessmentId: string;
  gradeVersion: number;
  physicalScore: number;
  systemScore: number;
  note: string;
  status: "open" | "resolved" | "rejected";
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
}

export interface ScanEvent {
  id: string;
  courseId: string;
  actorId: string;
  paperId: string;
  action: "resolved" | "denied";
  createdAt: string;
}

export interface IdempotencyRecord<T = unknown> {
  scope: string;
  key: string;
  fingerprint: string;
  response: T;
}

export interface DatabaseState {
  users: User[];
  courses: Course[];
  assessments: Assessment[];
  papers: Paper[];
  grades: Grade[];
  templates: CourseTemplate[];
  auditEvents: AuditEvent[];
  scanEvents: ScanEvent[];
  discrepancyReports: DiscrepancyReport[];
  gradeChangeRequests: GradeChangeRequest[];
  attendanceRecords: AttendanceRecord[];
  interactionRecords: InteractionRecord[];
  bonusRecords: BonusRecord[];
  categoryWeights: CourseCategoryWeight[];
  exportSnapshots: ExportSnapshot[];
  groups: StudentGroup[];
  groupMembers: StudentGroupMember[];
  idempotency: IdempotencyRecord[];
}
