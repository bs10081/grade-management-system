"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { PaperView } from "./student-portal";
import { CameraScanner } from "./camera-scanner";

type Stage = "paper" | "score" | "success" | "pending";
type ApiError = Error & { code?: string; details?: Record<string, unknown> };
type GradeWriteResponse = {
  outcome: "written" | "pending_approval";
  grade: { score: number | null; maxScore: number; version: number; locked: boolean };
  pendingRequest: null | {
    id: string;
    requestType: "threshold_exceeded" | "locked_grade_edit";
    requestedScore: number | null;
  };
  idempotentReplay: boolean;
};

export function TaScanner() {
  const [stage, setStage] = useState<Stage>("paper");
  const [paper, setPaper] = useState<PaperView | null>(null);
  const [input, setInput] = useState("");
  const [message, setMessage] = useState("");
  const [presenter, setPresenter] = useState(false);
  const [pendingScore, setPendingScore] = useState<number | null>(null);
  const [overwriteReason, setOverwriteReason] = useState("");
  const [approvalRequest, setApprovalRequest] = useState<GradeWriteResponse["pendingRequest"]>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastScan = useRef({ value: "", at: 0 });

  useEffect(() => { inputRef.current?.focus(); }, [stage, pendingScore]);

  function acceptScan(value: string): boolean {
    const now = Date.now();
    if (lastScan.current.value === value && now - lastScan.current.at < 1500) return false;
    lastScan.current = { value, at: now };
    return true;
  }

  async function processScan(rawValue: string) {
    const scanned = rawValue.trim();
    if (!scanned || !acceptScan(scanned)) return;
    setMessage("");
    if (stage === "paper") {
      setBusy(true);
      try {
        const result = await apiFetch<PaperView>(`/api/papers/resolve?token=${encodeURIComponent(scanned)}`);
        if (!result.permissions.canWrite) throw new Error("目前身分只能查閱，不能登分。");
        setPaper(result); setStage("score");
      } catch (reason) {
        setMessage((reason as Error).message);
      } finally { setBusy(false); }
      return;
    }
    const match = scanned.toUpperCase().match(/^PGSCORE:(\d{1,3})$/);
    if (!match) { setMessage("這不是成績 Code128，格式應為 PGSCORE:分數。"); return; }
    const score = Number(match[1]);
    if (!paper || score > paper.assessment.paperMaxScore) {
      setMessage(`分數必須介於 0 與 ${paper?.assessment.paperMaxScore ?? 0} 之間（紙本尺度）。`); return;
    }
    if (paper.grade.score != null) { setPendingScore(score); return; }
    await saveScore(score, false);
  }

  async function onScan(event: FormEvent) {
    event.preventDefault();
    const scanned = input;
    setInput("");
    await processScan(scanned);
  }

  async function saveScore(score: number, confirmOverwrite: boolean) {
    if (!paper) return;
    if (confirmOverwrite && overwriteReason.trim().length < 3) {
      setMessage("覆寫既有成績時，請填寫至少 3 個字的原因。");
      return;
    }
    setBusy(true); setMessage("");
    try {
      const result = await apiFetch<GradeWriteResponse>("/api/grades", {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          token: paper.token, score, expectedVersion: paper.grade.version, confirmOverwrite,
          note: confirmOverwrite ? overwriteReason.trim() : undefined,
        }),
      });
      setPaper({
        ...paper,
        grade: { ...paper.grade, score: result.grade.score, version: result.grade.version, locked: result.grade.locked },
      });
      setPendingScore(null); setOverwriteReason("");
      if (result.outcome === "pending_approval") {
        setApprovalRequest(result.pendingRequest);
        setStage("pending");
      } else {
        setStage("success");
      }
    } catch (reason) {
      const failure = reason as ApiError;
      if (failure.code === "OVERWRITE_CONFIRMATION_REQUIRED") setPendingScore(score);
      else if (failure.code === "VERSION_CONFLICT") setMessage(`版本衝突：${String(failure.details?.last_actor_name ?? "其他人")} 已先更新成績，請重新掃描紙本。`);
      else setMessage(failure.message);
    } finally { setBusy(false); }
  }

  function reset() {
    setStage("paper"); setPaper(null); setInput(""); setMessage(""); setPendingScore(null); setOverwriteReason(""); setApprovalRequest(null);
  }

  return (
    <div className={`scanner-shell ${presenter ? "presenter" : ""}`}>
      <div className="scanner-toolbar">
        <div className="stage-rail" aria-label="登分步驟">
          <span className={stage === "paper" ? "active" : "done"}><b>1</b>掃紙本 QR</span>
          <i />
          <span className={stage === "score" ? "active" : stage === "success" || stage === "pending" ? "done" : ""}><b>2</b>掃成績條碼</span>
          <i />
          <span className={stage === "success" || stage === "pending" ? "active" : ""}><b>3</b>完成</span>
        </div>
        <label className="toggle"><input type="checkbox" checked={presenter} onChange={(event) => setPresenter(event.target.checked)} /><span />投影隱私模式</label>
      </div>

      <section className="scanner-card">
        {stage === "paper" && <><p className="eyebrow">READY FOR PAPER</p><h2>掃描學生考卷 QR Code</h2><p className="muted">掃描槍請設定 Enter suffix；也可直接輸入 token 或完整網址。</p></>}
        {stage === "score" && paper && (
          <div className="scan-context sensitive">
            <div><span>學生</span><strong>{paper.student.displayName}</strong><small>{paper.student.studentId}</small></div>
            <div><span>評量</span><strong>{paper.assessment.title}</strong><small>{paper.assessment.paperMaxScore === paper.assessment.maxScore ? `滿分 ${paper.assessment.maxScore}` : `紙本 ${paper.assessment.paperMaxScore} 分 → 系統 ${paper.assessment.maxScore} 分制`}</small></div>
            <div><span>目前成績</span><strong>{paper.grade.score ?? "未登分"}</strong><small>版本 v{paper.grade.version}{paper.grade.locked ? " · 已鎖定" : ""}</small></div>
          </div>
        )}
        {stage === "score" && <><p className="eyebrow">PAPER LOCKED</p><h2>接著掃描 A4 成績條碼</h2></>}
        {stage === "success" && paper && <div className="success-state"><span>✓</span><p>成績已安全寫入</p><strong className="sensitive">{paper.grade.score} / {paper.assessment.maxScore}</strong><small>{paper.assessment.paperMaxScore === paper.assessment.maxScore ? "" : `紙本分數已按 ${paper.assessment.maxScore / paper.assessment.paperMaxScore} 倍換算 · `}已建立 audit event · 版本 v{paper.grade.version}{paper.grade.locked ? " · 已鎖定" : ""}</small></div>}
        {stage === "pending" && paper && <div className="success-state pending-state"><span>⌛</span><p>改分已送交老師審核</p><strong className="sensitive">{approvalRequest?.requestedScore} / {paper.assessment.maxScore}</strong><small>原成績仍為 {paper.grade.score} 分 · grade v{paper.grade.version} 未變更</small></div>}

        {stage !== "success" && stage !== "pending" && (
          <form className="wedge-form" onSubmit={onScan}>
            <label htmlFor="wedge-input">{stage === "paper" ? "紙本 QR 輸入" : "成績 Code128 輸入"}</label>
            <div><span className="scan-glyph">⌁</span><input ref={inputRef} id="wedge-input" autoComplete="off" value={input} onChange={(event) => setInput(event.target.value)} placeholder={stage === "paper" ? "紙本短碼或完整網址" : `PGSCORE:8（0–${paper?.assessment.paperMaxScore ?? 10}）`} disabled={busy || pendingScore !== null} /><button className="button primary" disabled={busy || pendingScore !== null}>{busy ? "處理中" : "送出"}</button></div>
          </form>
        )}

        {pendingScore !== null && paper && (
          <div className="overwrite-dialog" role="alertdialog" aria-label="確認覆寫成績">
            <strong>此紙本已登分，確認覆寫？</strong>
            <p className="sensitive">目前 {paper.grade.score} 分 → 新分數 {pendingScore} 分</p>
            <label>覆寫原因<textarea value={overwriteReason} onChange={(event) => setOverwriteReason(event.target.value)} minLength={3} maxLength={240} placeholder="例如：紙本複核後發現輸入錯誤" /></label>
            <div className="button-row"><button className="button danger" onClick={() => saveScore(pendingScore, true)} disabled={busy}>明確確認覆寫</button><button className="button ghost" onClick={() => setPendingScore(null)}>取消</button></div>
          </div>
        )}
        {message && <p className="notice danger">{message}</p>}
        {(stage === "success" || stage === "pending") && <button className="button primary full" onClick={reset}>掃描下一份紙本</button>}
      </section>

      <aside className="scanner-help">
        {(stage === "paper" || stage === "score") && <CameraScanner mode={stage} disabled={busy || pendingScore !== null} onScan={processScan} />}
        <span>紙本短碼在學生紙本右上角</span><code>PGD:…</code>
        <span>成績條碼測試</span><code>PGSCORE:8</code>
        <Link href="/ta/score-sheet">開啟 1–10 分 A4 Code128 表 →</Link>
      </aside>
    </div>
  );
}
