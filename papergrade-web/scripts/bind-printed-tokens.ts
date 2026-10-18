import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { assertValidToken, tokenFormatOf } from "@/lib/domain/token";
import { errors } from "@/lib/domain/errors";
import type { Paper, User } from "@/lib/domain/types";
import { withRepository } from "@/lib/repository/provider";
import type { Repository } from "@/lib/repository/repository";

/**
 * 把「已經印在紙上的 token」綁進 web 資料庫（維運入口）。
 *
 * 背景：`scripts/generate_la_worksheet.py` 印學習單時，token 是由評量代碼雙射推導的
 * legacy 格式（7 字元），並寫進 `papergrade-session_*.json`。web 端套用範本時會自己
 * mint 一批 current 格式（11 字元）的 token。兩批 token 沒有交集，所以學生手上那張
 * 紙的 QR 在 web 端 `findPaperByToken` 查不到 → 掃碼直接 `TOKEN_NOT_FOUND`。
 *
 * 綁定方式沿用 `reissuePaper` 的語意：舊紙本轉 `superseded`、新紙本 `version + 1`
 * 帶紙上 token，全程寫 audit，一次交易完成。
 *
 * 慣例與 `scripts/import_la_roster.py` 那一組相同：**預設 dry-run，要寫入必須明確
 * 給 `--commit`**；任何一筆對不上就整批不寫。
 *
 *   npm run papers:bind-printed -- --session ../papergrade-demo/papergrade-session_20261005.json \
 *     --course-id legacy-a36a2864b6e2-class-2 --assessment-id <uuid> [--commit]
 *
 * 正式站用容器跑（env 由 compose 提供）：
 *   docker compose run --rm web npm run papers:bind-printed -- --session ... --commit
 */

type SessionRosterEntry = { studentNo: string; name: string; note?: string };

type SessionFile = {
  schemaVersion: string;
  assessment: { id: string; code: string; title: string; maxScore: number; lessonDate?: string };
  roster: SessionRosterEntry[];
  tokens: string[];
};

type Options = {
  session?: string;
  courseId?: string;
  assessmentId?: string;
  actorId: string;
  reason: string;
  commit: boolean;
};

function parseArgs(argv: string[]): Options {
  const options: Options = {
    actorId: "legacy-a36a2864b6e2-user-1",
    reason: "綁定已印出之紙本 token（generate_la_worksheet）",
    commit: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--commit") { options.commit = true; continue; }
    const value = argv[index + 1];
    if (flag === "--session") { options.session = value; index += 1; continue; }
    if (flag === "--course-id") { options.courseId = value; index += 1; continue; }
    if (flag === "--assessment-id") { options.assessmentId = value; index += 1; continue; }
    if (flag === "--actor") { options.actorId = value; index += 1; continue; }
    if (flag === "--reason") { options.reason = value; index += 1; continue; }
    throw new Error(`未知參數：${flag}`);
  }
  if (!options.session || !options.courseId || !options.assessmentId) {
    throw new Error("需要 --session <json> --course-id <id> --assessment-id <id>");
  }
  return options;
}

async function loadSession(file: string): Promise<SessionFile> {
  const parsed = JSON.parse(await readFile(file, "utf8")) as SessionFile;
  if (parsed.schemaVersion !== "papergrade-session-v1") {
    throw new Error(`不支援的 session 格式：${parsed.schemaVersion}`);
  }
  if (parsed.roster.length !== parsed.tokens.length) {
    throw new Error(`roster ${parsed.roster.length} 與 tokens ${parsed.tokens.length} 數量不符`);
  }
  return parsed;
}

export interface BindPlanEntry {
  studentUserId: string;
  displayName: string;
  studentId: string;
  token: string;
  tokenFormat: "current" | "legacy";
  supersededPaperId?: string;
  supersededVersion?: number;
  newVersion: number;
}

export interface BindPlan {
  entries: BindPlanEntry[];
  alreadyBound: string[];
}

/**
 * 純函數：對照 session 名單與課程內既有紙本，排出要綁定的動作。
 * 任何一位學生在課程裡找不到使用者，就整批丟出例外（不留下半套狀態）。
 */
export function planPrintedTokenBinding(
  repo: Repository,
  input: {
    courseId: string;
    assessmentId: string;
    roster: SessionRosterEntry[];
    tokens: string[];
  },
): BindPlan {
  const assessment = repo.findAssessment(input.assessmentId);
  if (!assessment) throw errors.notFound("評量");
  if (assessment.courseId !== input.courseId) {
    throw errors.validation("評量不屬於指定的課程。", {
      assessmentCourseId: assessment.courseId, courseId: input.courseId,
    });
  }

  const byStudentId = new Map<string, User>();
  for (const user of repo.state().users) {
    if (user.studentId) byStudentId.set(user.studentId, user);
  }

  const entries: BindPlanEntry[] = [];
  const alreadyBound: string[] = [];
  const missing: string[] = [];

  input.roster.forEach((student, index) => {
    const token = assertValidToken(input.tokens[index]);
    const format = tokenFormatOf(token);
    const user = byStudentId.get(student.studentNo);
    if (!user) { missing.push(student.studentNo); return; }

    const existing = repo.findPaperByToken(token);
    if (existing) {
      if (existing.assessmentId !== input.assessmentId) {
        throw errors.validation("紙上 token 已綁在別的評量，拒絕重複使用。", {
          token, assessmentId: existing.assessmentId,
        });
      }
      alreadyBound.push(student.studentNo);
      return;
    }

    const active = repo.state().papers.find(
      (paper) => paper.assessmentId === input.assessmentId
        && paper.studentUserId === user.id && paper.status === "active",
    );
    entries.push({
      studentUserId: user.id, displayName: user.displayName, studentId: student.studentNo,
      token, tokenFormat: format,
      supersededPaperId: active?.id, supersededVersion: active?.version,
      newVersion: (active?.version ?? 0) + 1,
    });
  });

  if (missing.length > 0) {
    throw errors.validation("名單上有學號在課程找不到對應使用者，整批不寫入。", {
      studentIds: missing,
    });
  }
  return { entries, alreadyBound };
}

/** 套用計畫：舊紙本 superseded、新紙本帶紙上 token，逐筆寫 audit。 */
export function applyPrintedTokenBinding(
  repo: Repository,
  actor: User,
  plan: BindPlan,
  input: { courseId: string; assessmentId: string; reason: string },
): { bound: number; auditIds: string[] } {
  const now = new Date().toISOString();
  const auditIds: string[] = [];
  for (const entry of plan.entries) {
    const replacementId = randomUUID();
    if (entry.supersededPaperId) {
      const prior = repo.findPaperById(entry.supersededPaperId)!;
      const superseded: Paper = {
        ...prior, status: "superseded", supersededByPaperId: replacementId,
        statusReason: input.reason, statusChangedAt: now, statusChangedBy: actor.id,
      };
      repo.savePaper(superseded);
    }
    const paper: Paper = {
      id: replacementId, token: entry.token, studentUserId: entry.studentUserId,
      courseId: input.courseId, assessmentId: input.assessmentId,
      version: entry.newVersion, status: "active",
    };
    repo.savePaper(paper);
    const auditId = randomUUID();
    repo.appendAudit({
      id: auditId, courseId: input.courseId, actorId: actor.id, actorName: actor.displayName,
      action: "paper.reissued", targetType: "paper", targetId: replacementId,
      oldValue: entry.supersededPaperId
        ? { paperId: entry.supersededPaperId, status: "active", version: entry.supersededVersion }
        : null,
      newValue: {
        paperId: replacementId, status: "active", version: entry.newVersion,
        supersedesPaperId: entry.supersededPaperId ?? null,
        tokenHint: entry.token.slice(-4), tokenFormat: entry.tokenFormat,
        studentId: entry.studentId, reason: input.reason,
      },
      note: input.reason, createdAt: now,
    });
    auditIds.push(auditId);
  }
  return { bound: plan.entries.length, auditIds };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const session = await loadSession(options.session!);

  const result = await withRepository("write", (repo) => {
    const actor = repo.findUser(options.actorId);
    if (!actor) throw errors.notFound("操作者");
    const plan = planPrintedTokenBinding(repo, {
      courseId: options.courseId!, assessmentId: options.assessmentId!,
      roster: session.roster, tokens: session.tokens,
    });
    if (!options.commit) return { plan, applied: null as null | { bound: number; auditIds: string[] } };
    const applied = applyPrintedTokenBinding(repo, actor, plan, {
      courseId: options.courseId!, assessmentId: options.assessmentId!, reason: options.reason,
    });
    return { plan, applied };
  });
  const { plan, applied } = result;

  const formats = new Set(plan.entries.map((entry) => entry.tokenFormat));
  console.log(`評量 ${session.assessment.code}｜${session.assessment.title}`);
  console.log(`名單 ${session.roster.length} 人｜待綁定 ${plan.entries.length} 人｜已綁定 ${plan.alreadyBound.length} 人｜token 格式 ${[...formats].join("/")}`);
  for (const entry of plan.entries.slice(0, 5)) {
    console.log(`  ${entry.studentId} ${entry.displayName} → ${entry.token}（v${entry.newVersion}${entry.supersededPaperId ? `，取代 v${entry.supersededVersion}` : ""}）`);
  }
  if (plan.entries.length > 5) console.log(`  … 其餘 ${plan.entries.length - 5} 筆`);

  if (!applied) {
    console.log("✓ dry-run：未寫入。要寫入請加 --commit。");
    return;
  }
  console.log(`✓ 已綁定 ${applied.bound} 張紙本，寫入 ${applied.auditIds.length} 筆 audit。`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
