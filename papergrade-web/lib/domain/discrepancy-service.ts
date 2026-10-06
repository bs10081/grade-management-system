import { createHash, randomUUID } from "node:crypto";
import { authorizePaperRead, requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import type { DiscrepancyReport, User } from "./types";
import { errors } from "./errors";
import { assertValidToken } from "./token";
import { paperScoreRange, scoreScale } from "./scale";

export function createDiscrepancyReport(
  repo: Repository,
  actor: User,
  rawToken: string,
  physicalScore: number,
  note: string,
  idempotencyKey: string,
) {
  if (actor.role !== "student") throw errors.forbidden();
  const token = assertValidToken(rawToken);
  const paper = repo.findPaperByToken(token);
  if (!paper) throw errors.tokenNotFound();
  authorizePaperRead(repo, actor, paper);
  if (paper.status !== "active") throw errors.tokenNotFound();
  const assessment = repo.findAssessment(paper.assessmentId);
  if (!assessment || assessment.resultsState !== "published") {
    throw errors.validation("此評量成績尚未公布，暫時無法比對。");
  }
  const grade = repo.findGrade(actor.id, paper.assessmentId);
  if (!grade || grade.score == null) {
    throw errors.validation("系統尚無可供核對的成績。");
  }
  // 學生看的是紙上分數（學習單印 10 分），系統記的是成績簿尺度（100 分制）。
  const scale = scoreScale(assessment);
  const range = paperScoreRange(assessment);
  if (!Number.isFinite(physicalScore) || physicalScore < 0 || physicalScore > range.max) {
    throw errors.validation(range.message.replace("成績必須", "紙本分數必須"));
  }
  if (scale.toSystem(physicalScore) === grade.score) throw errors.validation("紙本與系統成績一致，不需建立差異回報。");
  const scope = `${actor.id}:${paper.id}:report-discrepancy`;
  const fingerprint = createHash("sha256")
    .update(`${paper.id}\0${grade.version}\0${physicalScore}\0${note}`).digest("hex");
  const prior = repo.findIdempotency<{ reportId: string }>(scope, idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw errors.idempotencyMismatch();
    return { report: reportView(repo, repo.state().discrepancyReports.find((item) => item.id === prior.response.reportId)!), idempotentReplay: true };
  }
  const open = repo.state().discrepancyReports.find((item) =>
    item.paperId === paper.id && item.gradeVersion === grade.version && item.status === "open");
  if (open) return { report: reportView(repo, open), idempotentReplay: true };

  const now = new Date().toISOString();
  const report: DiscrepancyReport = {
    id: randomUUID(), courseId: paper.courseId, paperId: paper.id,
    studentUserId: actor.id, assessmentId: paper.assessmentId, gradeVersion: grade.version,
    physicalScore, systemScore: grade.score, note, status: "open", createdAt: now,
  };
  repo.saveDiscrepancy(report);
  repo.appendAudit({
    id: randomUUID(), courseId: paper.courseId, actorId: actor.id, actorName: actor.displayName,
    action: "discrepancy.created", targetType: "discrepancy", targetId: report.id,
    oldValue: null,
    newValue: { paperId: paper.id, assessmentId: paper.assessmentId, gradeVersion: grade.version,
      physicalScore, systemScore: grade.score },
    note, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint, response: { reportId: report.id } });
  return { report: reportView(repo, report), idempotentReplay: false };
}

export function listDiscrepancyReports(repo: Repository, actor: User, courseId: string) {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return repo.state().discrepancyReports
    .filter((report) => report.courseId === courseId)
    .slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((report) => reportView(repo, report));
}

export function resolveDiscrepancyReport(
  repo: Repository,
  actor: User,
  reportId: string,
  resolution: "resolved" | "rejected",
  resolutionNote: string,
) {
  requireTeacher(actor);
  const report = repo.state().discrepancyReports.find((item) => item.id === reportId);
  if (!report) throw errors.notFound("差異回報");
  const course = repo.findCourse(report.courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("差異回報");
  if (report.status !== "open") throw errors.versionConflict({ entity: "discrepancy", current_status: report.status });
  const now = new Date().toISOString();
  const updated: DiscrepancyReport = {
    ...report, status: resolution, resolvedAt: now, resolvedBy: actor.id, resolutionNote,
  };
  repo.saveDiscrepancy(updated);
  repo.appendAudit({
    id: randomUUID(), courseId: report.courseId, actorId: actor.id, actorName: actor.displayName,
    action: `discrepancy.${resolution}`, targetType: "discrepancy", targetId: report.id,
    oldValue: { status: report.status }, newValue: { status: resolution, resolutionNote },
    note: resolutionNote, createdAt: now,
  });
  return reportView(repo, updated);
}

function reportView(repo: Repository, report: DiscrepancyReport) {
  const student = repo.findUser(report.studentUserId);
  const assessment = repo.findAssessment(report.assessmentId);
  return {
    ...report,
    student: { id: student?.id, displayName: student?.displayName, studentId: student?.studentId },
    assessment: { id: assessment?.id, title: assessment?.title, maxScore: assessment?.maxScore, paperMaxScore: assessment ? scoreScale(assessment).paperMaxScore : undefined },
  };
}
