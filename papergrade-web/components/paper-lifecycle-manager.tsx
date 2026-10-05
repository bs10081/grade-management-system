"use client";

import { FormEvent, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { PaperView } from "./student-portal";

type LifecycleResult = {
  paper: {
    id: string;
    version: number;
    status: "active" | "revoked" | "superseded";
    token?: string;
    tokenHint: string;
  };
  idempotentReplay: boolean;
};

export function PaperLifecycleManager() {
  const [token, setToken] = useState("");
  const [paper, setPaper] = useState<PaperView | null>(null);
  const [reason, setReason] = useState("");
  const [replacement, setReplacement] = useState<LifecycleResult["paper"] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<"reissue" | "revoke" | null>(null);

  async function resolve(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage(""); setReplacement(null);
    try {
      setPaper(await apiFetch<PaperView>(`/api/papers/resolve?token=${encodeURIComponent(token)}`));
    } catch (error) {
      setPaper(null); setMessage((error as Error).message);
    } finally { setBusy(false); }
  }

  async function mutate(action: "reissue" | "revoke") {
    if (!paper || reason.trim().length < 3) {
      setMessage("請填寫至少 3 個字的作廢／補印原因。"); return;
    }
    setBusy(true); setMessage("");
    try {
      const result = await apiFetch<LifecycleResult>(`/api/papers/${paper.paperId}/${action}`, {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ expectedVersion: paper.paperVersion, reason: reason.trim() }),
      });
      if (action === "reissue") {
        setReplacement(result.paper);
        setMessage("補印版本已建立；舊 QR 已立即失效。請列印下方新 QR。");
      } else {
        setMessage("紙本 QR 已作廢，後續掃描將被拒絕。");
      }
      setPaper(null);
      setPendingAction(null);
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <div className="template-layout">
      <section className="panel template-form">
        <h2>掃描或輸入紙本 QR</h2>
        <form onSubmit={resolve}>
          <label>紙本 token 或完整網址<input value={token} onChange={(event) => setToken(event.target.value)} required /></label>
          <button className="button primary full" disabled={busy}>{busy ? "處理中" : "安全查詢"}</button>
        </form>
        {message && <p className="notice neutral">{message}</p>}
      </section>
      <section className="panel template-form">
        <h2>生命週期操作</h2>
        {!paper && !replacement && <p className="muted">先查詢一份 active 紙本；只有授課老師可作廢或補印。</p>}
        {paper && <>
          <div className="scan-context">
            <div><span>學生</span><strong>{paper.student.displayName}</strong><small>{paper.student.studentId}</small></div>
            <div><span>評量</span><strong>{paper.assessment.title}</strong><small>{paper.course.name}</small></div>
            <div><span>版本</span><strong>v{paper.paperVersion}</strong><small>{paper.token.slice(-4)}</small></div>
          </div>
          <label>原因<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={240} placeholder="例如：學生遺失原卷，核准補印" /></label>
          <div className="button-row">
            <button className="button primary" onClick={() => setPendingAction("reissue")} disabled={busy}>補印新 QR</button>
            <button className="button danger" onClick={() => setPendingAction("revoke")} disabled={busy}>永久作廢</button>
          </div>
          {pendingAction && <div className="overwrite-dialog" role="alertdialog" aria-label="確認紙本生命週期操作">
            <strong>{pendingAction === "reissue" ? "確認補印並使舊 QR 失效？" : "確認永久作廢這份 QR？"}</strong>
            <p>此操作會立即寫入 audit，且舊 token 不可恢復。</p>
            <div className="button-row"><button className={`button ${pendingAction === "revoke" ? "danger" : "primary"}`} onClick={() => mutate(pendingAction)} disabled={busy}>明確確認{pendingAction === "reissue" ? "補印" : "作廢"}</button><button className="button ghost" onClick={() => setPendingAction(null)} disabled={busy}>取消</button></div>
          </div>}
        </>}
        {replacement?.token && <div className="replacement-paper">
          <img src={`/api/barcodes/qr?token=${encodeURIComponent(replacement.token)}`} alt="補印紙本的新 QR Code" referrerPolicy="no-referrer" />
          <div><span>新紙本 v{replacement.version}</span><code>{replacement.token}</code><small>此 token 只應出現在受控列印流程。</small></div>
        </div>}
      </section>
    </div>
  );
}
