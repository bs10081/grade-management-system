import { randomUUID } from "node:crypto";
import type { Repository } from "@/lib/repository/repository";
import type { User } from "./types";
import { assertValidToken } from "./token";
import { authorizePaperRead } from "@/lib/auth";
import { DomainError, errors } from "./errors";
import { scoreScale } from "./scale";

export function resolvePaper(repo: Repository, actor: User, rawToken: string) {
  const token = assertValidToken(rawToken);
  const paper = repo.findPaperByToken(token);
  if (!paper) throw errors.tokenNotFound();
  return paperView(repo, actor, paper, true);
}

function paperView(repo: Repository, actor: User, paper: ReturnType<Repository["findPaperByToken"]> & {}, recordScan: boolean) {
  authorizePaperRead(repo, actor, paper);
  if (paper.status === "revoked") throw errors.tokenRevoked();
  if (paper.status === "superseded") throw new DomainError(
    "TOKEN_SUPERSEDED", 410, "此紙本已被新版取代。",
  );

  const course = repo.findCourse(paper.courseId)!;
  const assessment = repo.findAssessment(paper.assessmentId)!;
  const student = repo.findUser(paper.studentUserId)!;
  const grade = repo.findGrade(paper.studentUserId, paper.assessmentId);
  const unpublishedForStudent = actor.role === "student" && assessment.resultsState !== "published";

  if (recordScan) {
    repo.appendScan({
      id: randomUUID(),
      courseId: course.id,
      actorId: actor.id,
      paperId: paper.id,
      action: "resolved",
      createdAt: new Date().toISOString(),
    });
  }

  return {
    paperId: paper.id,
    token: paper.token,
    paperVersion: paper.version,
    course: { id: course.id, name: course.name, term: course.term },
    assessment: {
      id: assessment.id,
      title: assessment.title,
      category: assessment.category,
      maxScore: assessment.maxScore,
      paperMaxScore: scoreScale(assessment).paperMaxScore,
    },
    student: { id: student.id, displayName: student.displayName, studentId: student.studentId },
    grade: unpublishedForStudent
      ? {
          state: "not_published" as const,
          score: null, status: "not_published" as const, version: 0,
          updatedAt: null, updatedBy: null, locked: false, publishedAt: null,
        }
      : grade
      ? {
          state: assessment.resultsState,
          score: grade.score,
          status: grade.status,
          version: grade.version,
          updatedAt: grade.updatedAt,
          updatedBy: repo.findUser(grade.updatedBy)?.displayName ?? "未知",
          locked: grade.locked,
          publishedAt: assessment.resultsPublishedAt ?? null,
        }
      : {
          state: assessment.resultsState,
          score: null, status: "missing" as const, version: 0,
          updatedAt: null, updatedBy: null, locked: false,
          publishedAt: assessment.resultsPublishedAt ?? null,
        },
    permissions: {
      canWrite: actor.role === "assistant" || actor.role === "teacher",
      isOwner: actor.id === student.id,
    },
  };
}

export function listStudentPapers(repo: Repository, actor: User) {
  if (actor.role !== "student") throw errors.forbidden();
  return repo.state().papers
    .filter((paper) => paper.studentUserId === actor.id && paper.status === "active")
    .map((paper) => paperView(repo, actor, paper, false));
}
