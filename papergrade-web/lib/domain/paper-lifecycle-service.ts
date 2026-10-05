import { createHash, randomUUID } from "node:crypto";
import { requireTeacher } from "@/lib/auth";
import type { Repository } from "@/lib/repository/repository";
import type { Paper, User } from "./types";
import { errors } from "./errors";
import { generateOpaqueToken } from "./token";

function authorizeManagement(repo: Repository, actor: User, paper: Paper) {
  requireTeacher(actor);
  const course = repo.findCourse(paper.courseId);
  if (!course || !course.memberIds.includes(actor.id)) throw errors.notFound("紙本");
}

function fingerprint(action: string, paperId: string, expectedVersion: number, reason: string) {
  return createHash("sha256").update(`${action}\0${paperId}\0${expectedVersion}\0${reason}`).digest("hex");
}

function activePaper(repo: Repository, actor: User, paperId: string, expectedVersion: number) {
  const paper = repo.findPaperById(paperId);
  if (!paper) throw errors.notFound("紙本");
  authorizeManagement(repo, actor, paper);
  if (paper.version !== expectedVersion) {
    throw errors.versionConflict({ entity: "paper", current_version: paper.version, current_status: paper.status });
  }
  if (paper.status !== "active") {
    throw errors.validation("只有 active 紙本可以作廢或補印。", { current_status: paper.status });
  }
  return paper;
}

export function revokePaper(
  repo: Repository,
  actor: User,
  paperId: string,
  expectedVersion: number,
  reason: string,
  idempotencyKey: string,
) {
  const paper = repo.findPaperById(paperId);
  if (!paper) throw errors.notFound("紙本");
  authorizeManagement(repo, actor, paper);
  const scope = `${actor.id}:${paper.id}:revoke-paper`;
  const fp = fingerprint("revoke", paper.id, expectedVersion, reason);
  const prior = repo.findIdempotency<{ paperId: string }>(scope, idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fp) throw errors.idempotencyMismatch();
    const existing = repo.findPaperById(prior.response.paperId)!;
    return { paper: lifecycleView(existing), idempotentReplay: true };
  }
  const current = activePaper(repo, actor, paperId, expectedVersion);
  const now = new Date().toISOString();
  const revoked: Paper = {
    ...current, status: "revoked", statusReason: reason,
    statusChangedAt: now, statusChangedBy: actor.id,
  };
  repo.savePaper(revoked);
  repo.appendAudit({
    id: randomUUID(), courseId: current.courseId, actorId: actor.id, actorName: actor.displayName,
    action: "paper.revoked", targetType: "paper", targetId: current.id,
    oldValue: { status: current.status, version: current.version },
    newValue: { status: revoked.status, version: revoked.version, reason },
    note: reason, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint: fp, response: { paperId: revoked.id } });
  return { paper: lifecycleView(revoked), idempotentReplay: false };
}

export function reissuePaper(
  repo: Repository,
  actor: User,
  paperId: string,
  expectedVersion: number,
  reason: string,
  idempotencyKey: string,
) {
  const paper = repo.findPaperById(paperId);
  if (!paper) throw errors.notFound("紙本");
  authorizeManagement(repo, actor, paper);
  const scope = `${actor.id}:${paper.id}:reissue-paper`;
  const fp = fingerprint("reissue", paper.id, expectedVersion, reason);
  const prior = repo.findIdempotency<{ paperId: string }>(scope, idempotencyKey);
  if (prior) {
    if (prior.fingerprint !== fp) throw errors.idempotencyMismatch();
    const existing = repo.findPaperById(prior.response.paperId)!;
    return { paper: lifecycleView(existing, true), idempotentReplay: true };
  }
  const current = activePaper(repo, actor, paperId, expectedVersion);
  const now = new Date().toISOString();
  const replacement: Paper = {
    id: randomUUID(), token: generateOpaqueToken(), studentUserId: current.studentUserId,
    courseId: current.courseId, assessmentId: current.assessmentId,
    version: current.version + 1, status: "active",
  };
  const superseded: Paper = {
    ...current, status: "superseded", supersededByPaperId: replacement.id,
    statusReason: reason, statusChangedAt: now, statusChangedBy: actor.id,
  };
  repo.savePaper(superseded);
  repo.savePaper(replacement);
  repo.appendAudit({
    id: randomUUID(), courseId: current.courseId, actorId: actor.id, actorName: actor.displayName,
    action: "paper.reissued", targetType: "paper", targetId: replacement.id,
    oldValue: { paperId: current.id, status: current.status, version: current.version },
    newValue: {
      paperId: replacement.id, status: replacement.status, version: replacement.version,
      supersedesPaperId: current.id, tokenHint: replacement.token.slice(-4), reason,
    },
    note: reason, createdAt: now,
  });
  repo.saveIdempotency({ scope, key: idempotencyKey, fingerprint: fp, response: { paperId: replacement.id } });
  return { paper: lifecycleView(replacement, true), idempotentReplay: false };
}

function lifecycleView(paper: Paper, includeToken = false) {
  return {
    id: paper.id,
    version: paper.version,
    status: paper.status,
    token: includeToken ? paper.token : undefined,
    tokenHint: paper.token.slice(-4),
    supersededByPaperId: paper.supersededByPaperId ?? null,
    statusReason: paper.statusReason ?? null,
    statusChangedAt: paper.statusChangedAt ?? null,
  };
}

