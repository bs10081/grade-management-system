import type {
  Assessment,
  AttendanceRecord,
  AuditEvent,
  BonusRecord,
  Course,
  CourseCategoryWeight,
  CourseTemplate,
  DatabaseState,
  DiscrepancyReport,
  Grade,
  GradeChangeRequest,
  IdempotencyRecord,
  Paper,
  ScanEvent,
  User,
} from "@/lib/domain/types";

export interface Repository {
  state(): DatabaseState;
  findUser(id: string): User | undefined;
  findCourse(id: string): Course | undefined;
  findAssessment(id: string): Assessment | undefined;
  findPaperById(id: string): Paper | undefined;
  findPaperByToken(token: string): Paper | undefined;
  findGrade(studentUserId: string, assessmentId: string): Grade | undefined;
  findGradeById(id: string): Grade | undefined;
  saveCourse(course: Course): void;
  saveCategoryWeight(weight: CourseCategoryWeight): void;
  saveGrade(grade: Grade): void;
  saveGradeChangeRequest(request: GradeChangeRequest): void;
  listTemplates(courseId: string): CourseTemplate[];
  saveTemplate(template: CourseTemplate): void;
  saveAssessment(assessment: Assessment): void;
  saveAttendance(record: AttendanceRecord): void;
  saveInteraction(record: DatabaseState["interactionRecords"][number]): void;
  findBonusById(id: string): BonusRecord | undefined;
  saveBonus(record: BonusRecord): void;
  saveExportSnapshot(snapshot: DatabaseState["exportSnapshots"][number]): void;
  savePaper(paper: Paper): void;
  appendAudit(event: AuditEvent): void;
  appendScan(event: ScanEvent): void;
  saveDiscrepancy(report: DiscrepancyReport): void;
  findIdempotency<T>(scope: string, key: string): IdempotencyRecord<T> | undefined;
  saveIdempotency(record: IdempotencyRecord): void;
}
