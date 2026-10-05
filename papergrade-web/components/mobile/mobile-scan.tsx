"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ScanEngine, scanBeep } from "../scan-engine";
import { loadMobileSettings, saveMobileContext, saveMobileSettings, type MobileSettings } from "../mobile-settings";
import { apiFetch } from "@/lib/client-api";

type Paper = {
  paperId: string;
  token: string;
  paperVersion: number;
  course: { id: string; name: string; term: string };
  assessment: { id: string; title: string; category: string; maxScore: number };
  student: { id: string; displayName: string; studentId: string };
  grade: {
    state: string; score: number | null; status: string; version: number;
    updatedAt: string | null; updatedBy: string | null; locked: boolean; publishedAt: string | null;
  };
  permissions: { canWrite: boolean; isOwner: boolean };
};

type WriteResult = {
  outcome: "written" | "pending_approval";
  grade: { score: number; maxScore: number; version: number; locked: boolean };
  pendingRequest: { id: string; status: string; requestType: string; requestedScore: number } | null;
  idempotentReplay: boolean;
};

type ApiFailure = Error & { code?: string; details?: Record<string, unknown> };

type Tone = "ok" | "warn" | "bad";

/** 短碼字元集（不含 0/1/I/O，含 L），涵蓋 current 32 字元與 legacy 31 字元兩代。 */
const TOKEN_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{7,16}$/;

const UNDO_STACK_CAP = 20;

/**
 * 掃描值 → 裸短碼。
 *
 * 不 import `lib/domain/token`：那份模組頂層 import `node:crypto`，進客戶端 bundle 會炸。
 * 這裡只做「剝外殼」：`PGD:TOKEN`、完整網址、`/p/<token>` 路徑、`ABC-DEF-G` 人眼格式
 * 都還原成大寫短碼；檢查碼由伺服器驗證（`assertValidToken`），手機端不複製校驗邏輯。
 * 回傳空字串代表這不是 PaperGrade 條碼。
 */
function extractToken(raw: string): string {
  let candidate = raw.trim().toUpperCase().replace(/^PGD:/, "");
  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).pathname.split("/").filter(Boolean).at(-1) ?? "";
    } catch {
      return "";
    }
  }
  if (candidate.startsWith("/")) candidate = candidate.split("/").filter(Boolean).at(-1) ?? "";
  const bare = candidate.replace(/[^0-9A-Z]/g, "");
  return TOKEN_PATTERN.test(bare) ? bare : "";
}

/** 掃描值是否像 PaperGrade 條碼（紙本 QR 或成績 Code128）。 */
function looksLikeScan(raw: string): boolean {
  const upper = raw.trim().toUpperCase();
  if (!upper) return false;
  if (upper.startsWith("PGSCORE:")) return true;
  return Boolean(extractToken(upper));
}

function scoreFromCode(raw: string): number | null {
  const match = raw.trim().toUpperCase().match(/^PGSCORE:(\d{1,3})$/);
  return match ? Number(match[1]) : null;
}

/**
 * 手機「掃」：選評量 → 連續掃描 → 定位 → 點分數即入帳。
 *
 * locked mode：只接受本場評量的 token，外場 token 直接拒絕並提示「非本評量」（spec §6.4）。
 * 分數輸入同時給快速分數鍵盤與系統鍵盤 + Enter（教室兩種手勢都要）。
 */
export function MobileScan() {
  const params = useSearchParams();
  const assessmentId = params.get("assessmentId");
  const tokenParam = params.get("token");

  const [settings, setSettings] = useState<MobileSettings>({ debounceMs: 1500, beep: true, privacy: false });
  const [paper, setPaper] = useState<Paper | null>(null);
  const [score, setScore] = useState("");
  const [note, setNote] = useState("");
  const [overwriteReason, setOverwriteReason] = useState("");
  const [needOverwrite, setNeedOverwrite] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<Tone>("ok");
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");
  const [undoStack, setUndoStack] = useState<{ score: number | null; version: number }[]>([]);
  const [progress, setProgress] = useState<{ graded: number; papers: number; missing: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastScanRef = useRef({ value: "", at: 0 });

  useEffect(() => { setSettings(loadMobileSettings()); }, []);

  /** 進度環：寫入後重拉 grading-list，手機端不自己算。 */
  const refreshProgress = useCallback((courseId: string, assessmentIdOfPaper: string) => {
    apiFetch<{ selected: { gradedCount: number; paperCount: number; missingCount: number } | null }>(
      `/api/staff/grading-list?courseId=${encodeURIComponent(courseId)}&assessmentId=${encodeURIComponent(assessmentIdOfPaper)}`,
    ).then((data) => {
      if (data.selected) setProgress({ graded: data.selected.gradedCount, papers: data.selected.paperCount, missing: data.selected.missingCount });
    }).catch(() => undefined);
  }, []);

  const notify = useCallback((nextTone: Tone, text: string, sound: "ok" | "dup" | "save" | "bad" = nextTone === "ok" ? "ok" : "bad") => {
    setTone(nextTone);
    setMessage(text);
    if (settings.beep) scanBeep(sound);
  }, [settings.beep]);

  const commit = useCallback(async (value: number, options: { confirmOverwrite?: boolean; note?: string; reason?: string } = {}) => {
    if (!paper) return false;
    if (paper.grade.locked) {
      notify("bad", "✗ 成績已鎖定，助教不能直接改；請由學生走差異回報、老師走改分審核。");
      return false;
    }
    if (!Number.isInteger(value) || value < 0) {
      notify("bad", "✗ 分數必須是 0 以上的整數。");
      return false;
    }
    if (value > paper.assessment.maxScore) {
      notify("bad", `✗ 分數不能超過滿分 ${paper.assessment.maxScore}。`);
      return false;
    }
    if (options.confirmOverwrite && (options.reason ?? overwriteReason).trim().length < 3) {
      notify("warn", "⚠ 覆寫原因至少要有 3 個字。");
      return false;
    }
    setBusy(true);
    try {
      const result = await apiFetch<WriteResult>("/api/grades", {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          token: paper.token,
          score: value,
          expectedVersion: paper.grade.version,
          confirmOverwrite: options.confirmOverwrite === true,
          // 覆寫原因沒有專屬欄位（`gradeSchema` 只有 note），所以併入 note 進 audit。
          ...(() => {
            const parts = [options.note?.trim(), note.trim(), options.confirmOverwrite ? `覆寫原因：${(options.reason ?? overwriteReason).trim()}` : ""]
              .filter((part): part is string => Boolean(part));
            return parts.length ? { note: parts.join("；").slice(0, 240) } : {};
          })(),
        }),
      });
      if (result.outcome === "pending_approval") {
        const typeLabel = result.pendingRequest?.requestType === "locked_grade_edit" ? "鎖定成績改分" : "超閾值改分";
        notify("warn", `⚠ 已送出${typeLabel}：申請 ${result.pendingRequest?.requestedScore ?? "—"} 分，需老師核准後才生效；現分不變。`, "ok");
      } else {
        // 復原堆疊：記寫入「前」的狀態，復原就是把它寫回去。
        setUndoStack((stack) => [...stack, { score: paper.grade.score, version: paper.grade.version }].slice(-UNDO_STACK_CAP));
        notify("ok", `✓ 已寫入 ${result.grade.score} / ${result.grade.maxScore}（v${result.grade.version}${result.grade.locked ? "・已自動鎖定" : ""}）`, "save");
        setPaper((current) => current && { ...current, grade: { ...current.grade, score: result.grade.score, version: result.grade.version, locked: result.grade.locked } });
        refreshProgress(paper.course.id, paper.assessment.id);
      }
      setNeedOverwrite(false);
      setOverwriteReason("");
      setNote("");
      return true;
    } catch (reason) {
      const failure = reason as ApiFailure;
      if (failure.code === "OVERWRITE_CONFIRMATION_REQUIRED") {
        setNeedOverwrite(true);
        notify("warn", "⚠ 這張已有成績，覆寫需要填寫原因（≥3 字）。");
      } else if (failure.code === "VERSION_CONFLICT") {
        notify("bad", `✗ 版本衝突：${String(failure.details?.last_actor_name ?? "其他人")} 已先更新。請重新掃這張紙本。`);
      } else if (failure.code === "GRADE_LOCKED") {
        notify("bad", "✗ 成績已鎖定：助教請走改分審核，老師須先解鎖。");
      } else if (failure.code === "PENDING_REQUEST_EXISTS") {
        notify("bad", "✗ 這張已有待審改分申請，不能重複送出。");
      } else {
        notify("bad", `✗ ${failure.message}`);
      }
      return false;
    } finally {
      setBusy(false);
    }
  }, [paper, note, overwriteReason, notify, refreshProgress]);

  const resolve = useCallback(async (raw: string) => {
    const token = extractToken(raw);
    if (!token) return;
    setBusy(true);
    try {
      const result = await apiFetch<Paper>(`/api/papers/resolve?token=${encodeURIComponent(token)}`);
      // locked mode：非本場評量的 token 一律拒絕。
      if (assessmentId && result.assessment.id !== assessmentId) {
        notify("bad", `⚠ 非本評量：這張屬於「${result.assessment.title}」。要換場請回到 /m 重選。`);
        return;
      }
      if (!result.permissions.canWrite) {
        notify("bad", "✗ 目前身分只能查閱，不能登分。");
        return;
      }
      setPaper(result);
      saveMobileContext({ courseId: result.course.id, assessmentId: result.assessment.id, title: result.assessment.title });
      setUndoStack([]);
      refreshProgress(result.course.id, result.assessment.id);
      setScore(result.grade.score === null ? "" : String(result.grade.score));
      setNeedOverwrite(false);
      setOverwriteReason("");
      if (result.grade.score === null) notify("ok", `✓ 定位：${settings.privacy ? "（隱私遮蔽）" : result.student.displayName}・未登分`);
      else notify("warn", `⚠ 定位：${settings.privacy ? "（隱私遮蔽）" : result.student.displayName}・已登 ${result.grade.score}（v${result.grade.version}），寫入會覆寫`);
      inputRef.current?.focus();
    } catch (reason) {
      const failure = reason as ApiFailure;
      notify("bad", failure.code === "TOKEN_NOT_FOUND"
        ? "✗ 找不到這張紙本（短碼無效、不属于你的課程，或已作廢）。"
        : failure.code === "TOKEN_REVOKED"
          ? "✗ 此紙本已作廢，不能登分。"
          : failure.code === "INVALID_TOKEN"
            ? "✗ 短碼格式或檢查碼錯誤。"
            : `✗ ${failure.message}`);
    } finally {
      setBusy(false);
    }
  }, [assessmentId, notify]);

  // 深連結：/m/scan?token=… 直接落點在該張紙本（從「單」點進來）。
  useEffect(() => {
    if (tokenParam) void resolve(tokenParam);
  }, [tokenParam, resolve]);

  const accept = useCallback((raw: string) => {
    // 相機逐格解碼會重複吐同一個值：先過裝置端防重間隔（ScanEngine 內建 1500ms 之外的一層）。
    const trimmed = raw.trim();
    const now = Date.now();
    if (lastScanRef.current.value === trimmed && now - lastScanRef.current.at < settings.debounceMs) return false;
    lastScanRef.current = { value: trimmed, at: now };

    if (!looksLikeScan(trimmed)) {
      notify("bad", "⚠ 這不是 PaperGrade 條碼：紙本應為「PGD:短碼」或裸短碼，分數條碼應為「PGSCORE:分數」。");
      return false;
    }

    // 成績 Code128：定位完成後直接寫入，掃到即登分。
    const fromCode = scoreFromCode(trimmed);
    if (fromCode === null) return true;
    if (!paper) {
      notify("bad", "✗ 先掃紙本 QR 定位，再掃成績條碼。");
      return false;
    }
    if (fromCode > paper.assessment.maxScore) {
      notify("bad", `✗ 條碼分數 ${fromCode} 超過滿分 ${paper.assessment.maxScore}。`);
      return false;
    }
    setScore(String(fromCode));
    void commit(fromCode, { confirmOverwrite: paper.grade.score !== null, reason: "掃描成績條碼" });
    return false;
  }, [paper, commit, notify, settings.debounceMs]);

  /** 復原上一筆：取堆疊頂端（上次寫入前的狀態），走同一條寫入路徑。 */
  function restorePrevious() {
    const entry = undoStack.at(-1);
    if (!paper || !entry) return;
    if (entry.score === null) {
      notify("warn", "⚠ 上一筆原本沒有成績；要撤銷本次登分請用桌面控制台的逐筆處理。");
      return;
    }
    setScore(String(entry.score));
    void commit(entry.score, { confirmOverwrite: true, reason: "復原上一筆（手機端復原）" });
  }

  /** 點分數鍵盤：未登分直接入帳；已有成績一律先開覆寫確認，絕不靜默覆寫。 */
  function tapScore(value: number) {
    setScore(String(value));
    if (paper && paper.grade.score !== null) {
      setNeedOverwrite(true);
      notify("warn", `⚠ 這張已有成績（${paper.grade.score}），覆寫請填原因後確認 ${value} 分。`);
      return;
    }
    void commit(value);
  }

  const padScores = useMemo(() => {
    if (!paper) return [];
    return Array.from({ length: paper.assessment.maxScore + 1 }, (_, index) => index);
  }, [paper]);

  function onScoreKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const value = Number(score);
    if (!Number.isFinite(value)) { notify("bad", "✗ 請輸入數字分數。"); return; }
    void commit(value, { confirmOverwrite: needOverwrite });
  }

  function onManual(event: React.FormEvent) {
    event.preventDefault();
    if (!manual.trim()) return;
    void resolve(manual);
    setManual("");
  }

  function togglePrivacy() {
    const next = { ...settings, privacy: !settings.privacy };
    setSettings(next);
    saveMobileSettings(next);
    if (paper) saveMobileContext({ courseId: paper.course.id, assessmentId: paper.assessment.id, title: paper.assessment.title });
  }

  return (
    <>
      <div className="ui-statusline">
        <span className={`ui-dot ${tone === "ok" ? "" : tone === "warn" ? "warn" : "bad"}`} />
        <span>{paper?.course.name ?? "本場評量"}</span>
        <span className="sep">｜</span>
        <span>{paper?.assessment.title ?? (assessmentId ? "載入中" : "未選評量")}</span>
        <span className="grow">
          {progress ? (
            <span className="ui-ring" style={{ ["--ui-progress" as string]: `${progress.papers ? Math.round((progress.graded / progress.papers) * 100) : 0}%` }}><i>{progress.graded}</i></span>
          ) : null}
          {progress?.papers ?? 0}
        </span>
      </div>

      <div className="ui-app-body scroll">
        {!assessmentId && !paper ? (
          <p className="notice neutral">尚未選評量。請到 <Link href="/m">/m</Link> 選一場；從「單」點某張紙本會直接落點在這裡。</p>
        ) : null}

        <ScanEngine tall accept={accept} onScan={(raw) => void resolve(raw)} disabled={busy} />

        {message ? (
          <p className={`notice ${tone === "bad" ? "danger" : tone === "warn" ? "neutral" : "success"}`} style={{ margin: 0 }}>{message}</p>
        ) : null}

        {paper ? (
          <>
            <div className="ui-locate">
              <div className="ui-locate-name">
                {settings.privacy ? <span>姓名已遮蔽（投影隱私）</span> : paper.student.displayName}
                <span className="mono">{paper.student.studentId}</span>
              </div>
              <div className="ui-chips">
                <span className="ui-chip" aria-pressed>滿分 {paper.assessment.maxScore}</span>
                <span className="ui-chip" aria-pressed>紙本 v{paper.paperVersion}</span>
                <span className="ui-chip" aria-pressed={paper.grade.score !== null}>
                  {paper.grade.score === null ? "未登分" : `已登 ${paper.grade.score} · v${paper.grade.version}`}
                </span>
                {paper.grade.locked ? <span className="ui-chip" aria-pressed>已鎖定</span> : null}
              </div>
            </div>

            <div className="ui-scoreline">
              <span className="muted">分數</span>
              <input
                ref={inputRef}
                value={score}
                inputMode="decimal"
                autoComplete="off"
                aria-label="分數"
                onChange={(event) => setScore(event.target.value)}
                onKeyDown={onScoreKey}
                placeholder="0"
              />
              <b>/ {paper.assessment.maxScore}</b>
            </div>

            <div className={`ui-pad ${padScores.length > 25 ? "cols-6" : ""}`}>
              {padScores.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={value === 0 ? "zero" : value === paper.assessment.maxScore ? "wide" : undefined}
                  aria-pressed={score === String(value)}
                  disabled={busy}
                  onClick={() => tapScore(value)}
                >
                  {value}
                </button>
              ))}
              <button
                type="button"
                className="miss"
                disabled={busy}
                onClick={() => { setScore("0"); void commit(0, { confirmOverwrite: paper.grade.score !== null, note: "缺登", reason: "缺登（本人未到）" }); }}
              >
                缺登
              </button>
            </div>

            <div className="button-row">
              <button className="button ghost" type="button" disabled={busy} onClick={() => { setScore(""); setPaper(null); setMessage(""); setNote(""); setUndoStack([]); }}>
                換下一張
              </button>
              <button className="button ghost" type="button" disabled={busy || undoStack.length === 0} onClick={restorePrevious}>
                復原上一筆（{undoStack.length}）
              </button>
            </div>

            {needOverwrite ? (
              <div className="ui-acc">
                <details open>
                  <summary>覆寫確認</summary>
                  <div className="ui-acc-body">
                    <p className="muted" style={{ margin: 0 }}>這張已有成績（{paper.grade.score}，v{paper.grade.version}）。覆寫必須寫原因，會進 audit。</p>
                    <label style={{ display: "grid", gap: 5 }}>
                      <span className="muted">覆寫原因（至少 3 字）</span>
                      <input value={overwriteReason} onChange={(event) => setOverwriteReason(event.target.value)} aria-label="覆寫原因" />
                    </label>
                    <button
                      className="button danger"
                      type="button"
                      disabled={busy || overwriteReason.trim().length < 3}
                      onClick={() => void commit(Number(score), { confirmOverwrite: true })}
                    >
                      確認覆寫為 {score || "—"}
                    </button>
                  </div>
                </details>
              </div>
            ) : null}

            <div className="ui-acc">
              <details>
                <summary>備註與隱私</summary>
                <div className="ui-acc-body">
                  <label style={{ display: "grid", gap: 5 }}>
                    <span className="muted">備註（寫入 audit）</span>
                    <input value={note} onChange={(event) => setNote(event.target.value)} aria-label="備註" placeholder="例：補交、當堂更正" />
                  </label>
                  <button className="button ghost" type="button" onClick={togglePrivacy}>
                    投影隱私模式：{settings.privacy ? "開啟（姓名遮蔽）" : "關閉"}
                  </button>
                </div>
              </details>
            </div>
          </>
        ) : null}

        <form className="ui-acc" onSubmit={onManual}>
          <details>
            <summary>沒有相機：手動輸入 token</summary>
            <div className="ui-acc-body">
              <p className="muted" style={{ margin: 0 }}>可貼 token、<code className="mono">PGD:TOKEN</code>、<code className="mono">ABC-DEF-G</code> 人眼格式，或 <code className="mono">/p/&lt;token&gt;</code> 網址。</p>
              <div className="button-row">
                <input value={manual} onChange={(event) => setManual(event.target.value)} aria-label="紙本 token" className="mono" style={{ flex: 1 }} />
                <button className="button secondary" type="submit">定位</button>
              </div>
            </div>
          </details>
        </form>

        <div className="ui-chips">
          <Link href={`/m/list${assessmentId ? `?assessmentId=${encodeURIComponent(assessmentId)}` : ""}`} className="ui-chip" aria-pressed>看清單</Link>
          <Link href="/m" className="ui-chip" aria-pressed>換評量</Link>
        </div>
      </div>
    </>
  );
}
