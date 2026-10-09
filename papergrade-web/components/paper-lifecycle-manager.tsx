"use client";

import { FormEvent, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { PaperView } from "./student-portal";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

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
    <div className="grid grid-cols-[1.25fr_.75fr] items-start gap-4 max-[1000px]:grid-cols-1">
      <section className="sticky top-[100px] rounded-xl border border-border bg-card p-6 max-[1000px]:static">
        <h2 className="m-0 mb-3 font-heading text-[26px] font-medium">掃描或輸入紙本 QR</h2>
        <form className="grid gap-3" onSubmit={resolve}>
          <Field><FieldLabel htmlFor="paper-token">紙本 token 或完整網址</FieldLabel><Input id="paper-token" value={token} onChange={(event) => setToken(event.target.value)} required /></Field>
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "處理中" : "安全查詢"}</Button>
        </form>
        {message && <Alert className="mt-3"><AlertDescription>{message}</AlertDescription></Alert>}
      </section>
      <section className="sticky top-[100px] rounded-xl border border-border bg-card p-6 max-[1000px]:static">
        <h2 className="m-0 mb-3 font-heading text-[26px] font-medium">生命週期操作</h2>
        {!paper && !replacement && <p className="text-muted-foreground">先查詢一份 active 紙本；只有授課老師可作廢或補印。</p>}
        {paper && <>
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded-xl bg-[#30433b] max-[680px]:grid-cols-1">
            <div className="flex flex-col bg-[#22342d] p-[15px]"><span className="text-[11px] text-[#91a39b]">學生</span><strong className="my-1">{paper.student.displayName}</strong><small className="text-[11px] text-[#91a39b]">{paper.student.studentId}</small></div>
            <div className="flex flex-col bg-[#22342d] p-[15px]"><span className="text-[11px] text-[#91a39b]">評量</span><strong className="my-1">{paper.assessment.title}</strong><small className="text-[11px] text-[#91a39b]">{paper.course.name}</small></div>
            <div className="flex flex-col bg-[#22342d] p-[15px]"><span className="text-[11px] text-[#91a39b]">版本</span><strong className="my-1">v{paper.paperVersion}</strong><small className="text-[11px] text-[#91a39b]">{paper.token.slice(-4)}</small></div>
          </div>
          <Field className="mt-[18px]"><FieldLabel htmlFor="lifecycle-reason">原因</FieldLabel><Textarea id="lifecycle-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={240} placeholder="例如：學生遺失原卷，核准補印" /></Field>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <Button onClick={() => setPendingAction("reissue")} disabled={busy}>補印新 QR</Button>
            <Button variant="destructive" onClick={() => setPendingAction("revoke")} disabled={busy}>永久作廢</Button>
          </div>
          {pendingAction && <div role="alertdialog" aria-label="確認紙本生命週期操作" className="mt-4 rounded-xl border border-warning/40 bg-warning/8 p-[19px]">
            <strong>{pendingAction === "reissue" ? "確認補印並使舊 QR 失效？" : "確認永久作廢這份 QR？"}</strong>
            <p className="text-muted-foreground">此操作會立即寫入 audit，且舊 token 不可恢復。</p>
            <div className="mt-3 flex flex-wrap gap-2.5"><Button variant={pendingAction === "revoke" ? "destructive" : "default"} onClick={() => mutate(pendingAction)} disabled={busy}>明確確認{pendingAction === "reissue" ? "補印" : "作廢"}</Button><Button variant="ghost" onClick={() => setPendingAction(null)} disabled={busy}>取消</Button></div>
          </div>}
        </>}
        {replacement?.token && <div className="mt-4 grid grid-cols-[150px_1fr] items-center gap-[18px] rounded-xl border border-border bg-white p-[18px] max-[680px]:grid-cols-1">
          <img className="size-[150px] object-contain [image-rendering:crisp-edges]" src={`/api/barcodes/qr?token=${encodeURIComponent(replacement.token)}`} alt="補印紙本的新 QR Code" referrerPolicy="no-referrer" />
          <div className="grid min-w-0 gap-2"><span>新紙本 v{replacement.version}</span><code className="break-all text-[15px]">{replacement.token}</code><small className="text-muted-foreground">此 token 只應出現在受控列印流程。</small></div>
        </div>}
      </section>
    </div>
  );
}
