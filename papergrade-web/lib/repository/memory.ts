import type { BonusRecord, DatabaseState, Grade, IdempotencyRecord } from "@/lib/domain/types";
import type { Repository } from "./repository";
import { makeSeedState } from "./seed";

export class MemoryRepository implements Repository {
  constructor(private database: DatabaseState) {}

  state() { return this.database; }
  findUser(id: string) { return this.database.users.find((item) => item.id === id); }
  findCourse(id: string) { return this.database.courses.find((item) => item.id === id); }
  findAssessment(id: string) { return this.database.assessments.find((item) => item.id === id); }
  findPaperById(id: string) { return this.database.papers.find((item) => item.id === id); }
  findPaperByToken(token: string) { return this.database.papers.find((item) => item.token === token); }
  findGrade(studentUserId: string, assessmentId: string) {
    return this.database.grades.find((item) => item.studentUserId === studentUserId && item.assessmentId === assessmentId);
  }
  findGradeById(id: string) { return this.database.grades.find((item) => item.id === id); }
  saveCourse(course: DatabaseState["courses"][number]) {
    const index = this.database.courses.findIndex((item) => item.id === course.id);
    if (index >= 0) this.database.courses[index] = course;
    else this.database.courses.push(course);
  }
  saveCategoryWeight(weight: DatabaseState["categoryWeights"][number]) {
    const index = this.database.categoryWeights.findIndex((item) => item.id === weight.id);
    if (index >= 0) this.database.categoryWeights[index] = weight;
    else this.database.categoryWeights.push(weight);
  }
  saveGrade(grade: Grade) {
    const index = this.database.grades.findIndex((item) => item.id === grade.id);
    if (index >= 0) this.database.grades[index] = grade;
    else this.database.grades.push(grade);
  }
  saveGradeChangeRequest(request: DatabaseState["gradeChangeRequests"][number]) {
    const index = this.database.gradeChangeRequests.findIndex((item) => item.id === request.id);
    if (index >= 0) this.database.gradeChangeRequests[index] = request;
    else this.database.gradeChangeRequests.push(request);
  }
  listTemplates(courseId: string) { return this.database.templates.filter((item) => item.courseId === courseId); }
  saveTemplate(template: DatabaseState["templates"][number]) { this.database.templates.push(template); }
  saveAssessment(assessment: DatabaseState["assessments"][number]) {
    const index = this.database.assessments.findIndex((item) => item.id === assessment.id);
    if (index >= 0) this.database.assessments[index] = assessment;
    else this.database.assessments.push(assessment);
  }
  saveAttendance(record: DatabaseState["attendanceRecords"][number]) {
    const index = this.database.attendanceRecords.findIndex((item) => item.id === record.id);
    if (index >= 0) this.database.attendanceRecords[index] = record;
    else this.database.attendanceRecords.push(record);
  }
  saveInteraction(record: DatabaseState["interactionRecords"][number]) {
    const index = this.database.interactionRecords.findIndex((item) => item.id === record.id);
    if (index >= 0) this.database.interactionRecords[index] = record;
    else this.database.interactionRecords.push(record);
  }
  findBonusById(id: string) { return this.database.bonusRecords.find((item) => item.id === id); }
  saveBonus(record: BonusRecord) {
    const index = this.database.bonusRecords.findIndex((item) => item.id === record.id);
    if (index >= 0) this.database.bonusRecords[index] = record;
    else this.database.bonusRecords.push(record);
  }
  saveExportSnapshot(snapshot: DatabaseState["exportSnapshots"][number]) {
    const index = this.database.exportSnapshots.findIndex((item) => item.id === snapshot.id);
    if (index >= 0) this.database.exportSnapshots[index] = snapshot;
    else this.database.exportSnapshots.push(snapshot);
  }
  savePaper(paper: DatabaseState["papers"][number]) {
    const index = this.database.papers.findIndex((item) => item.id === paper.id);
    if (index >= 0) this.database.papers[index] = paper;
    else this.database.papers.push(paper);
  }
  appendAudit(event: DatabaseState["auditEvents"][number]) { this.database.auditEvents.push(event); }
  appendScan(event: DatabaseState["scanEvents"][number]) { this.database.scanEvents.push(event); }
  saveDiscrepancy(report: DatabaseState["discrepancyReports"][number]) {
    const index = this.database.discrepancyReports.findIndex((item) => item.id === report.id);
    if (index >= 0) this.database.discrepancyReports[index] = report;
    else this.database.discrepancyReports.push(report);
  }
  findIdempotency<T>(scope: string, key: string) {
    return this.database.idempotency.find((item) => item.scope === scope && item.key === key) as IdempotencyRecord<T> | undefined;
  }
  saveIdempotency(record: IdempotencyRecord) { this.database.idempotency.push(record); }
}

declare global {
  var __papergradeRepository: MemoryRepository | undefined;
}

export function createMemoryRepository(state = makeSeedState()): Repository {
  return new MemoryRepository(state);
}

export function getRepository(): Repository {
  if (!globalThis.__papergradeRepository) {
    globalThis.__papergradeRepository = new MemoryRepository(makeSeedState());
  }
  return globalThis.__papergradeRepository;
}

export function resetRepositoryForTests(): Repository {
  globalThis.__papergradeRepository = new MemoryRepository(makeSeedState());
  return globalThis.__papergradeRepository;
}
