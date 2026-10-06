import { createHash, randomUUID } from "node:crypto";
import type { Repository } from "@/lib/repository/repository";
import type { Assessment, CourseTemplate, User } from "./types";
import { requireTeacher } from "@/lib/auth";
import { errors } from "./errors";
import { generateOpaqueToken } from "./token";

export interface TemplateInput {
  name: string;
  description: string;
  assessmentTitle: string;
  category: string;
  maxScore: number;
  paperMaxScore?: number;
  weight: number;
  riskThreshold: number;
  lessonDate?: string;
}

export function listTemplates(repo: Repository, actor: User, courseId: string) {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  return repo.listTemplates(courseId);
}

export function createTemplate(repo: Repository, actor: User, courseId: string, input: TemplateInput) {
  requireTeacher(actor);
  const course = repo.findCourse(courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("課程");
  const now = new Date().toISOString();
  const template: CourseTemplate = {
    id: randomUUID(),
    courseId,
    ...input,
    version: 1,
    createdBy: actor.id,
  };
  repo.saveTemplate(template);
  repo.appendAudit({
    id: randomUUID(), courseId, actorId: actor.id, actorName: actor.displayName,
    action: "template.created", targetType: "template", targetId: template.id,
    oldValue: null, newValue: template, note: "建立課程評量範本", createdAt: now,
  });
  return template;
}

export function applyTemplate(
  repo: Repository,
  actor: User,
  templateId: string,
  expectedVersion: number,
  idempotencyKey: string,
  title?: string,
) {
  requireTeacher(actor);
  const template = repo.state().templates.find((item) => item.id === templateId);
  if (!template) throw errors.notFound("範本");
  const course = repo.findCourse(template.courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("範本");
  if (expectedVersion !== template.version) {
    throw errors.versionConflict({ current_version: template.version, entity: "template" });
  }
  const scope = `${actor.id}:${template.id}:apply-template`;
  const appliedTitle = title?.trim() || template.assessmentTitle;
  const fp = createHash("sha256").update(`${template.id}:${template.version}:${appliedTitle}`).digest("hex");
  const prior = repo.findIdempotency<ReturnType<typeof applicationResult>>(scope, idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fp) throw errors.idempotencyMismatch();
    return { ...prior.response, idempotentReplay: true };
  }
  if (course.isLocked) throw errors.courseLocked({ course_id: course.id });

  const assessment = {
    id: randomUUID(),
    courseId: template.courseId,
    title: appliedTitle,
    category: template.category,
    maxScore: template.maxScore,
    paperMaxScore: template.paperMaxScore,
    weight: template.weight,
    riskThreshold: template.riskThreshold,
    lessonDate: template.lessonDate,
    createdFromTemplateId: template.id,
    resultsState: "draft" as const,
    publicationVersion: 1,
  };
  repo.saveAssessment(assessment);
  const students = repo.state().users.filter((user) => user.role === "student" && course.memberIds.includes(user.id));
  for (const student of students) {
    repo.savePaper({
      id: randomUUID(), token: generateOpaqueToken(), studentUserId: student.id,
      courseId: course.id, assessmentId: assessment.id, version: 1, status: "active",
    });
  }
  repo.appendAudit({
    id: randomUUID(), courseId: course.id, actorId: actor.id, actorName: actor.displayName,
    action: "template.applied", targetType: "assessment", targetId: assessment.id,
    oldValue: null, newValue: { assessment, paperCount: students.length },
    note: `套用範本：${template.name}`, createdAt: new Date().toISOString(),
  });
  const response = applicationResult(assessment, students.length);
  repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint: fp, response });
  return { ...response, idempotentReplay: false };
}

function applicationResult(assessment: Assessment, paperCount: number) {
  return { assessment, paperCount };
}
