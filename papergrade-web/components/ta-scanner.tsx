"use client";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { PaperView } from "./student-portal";
import { CameraScanner } from "./camera-scanner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BrandButton } from "./brand-button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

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
    <div className={`grid grid-cols-[1fr_250px] gap-4 max-[1000px]:grid-cols-1 ${presenter ? "[&_.sensitive]:blur-[8px] [&_.sensitive]:select-none" : ""}`}>
      <div className="col-span-full flex items-center justify-between rounded-xl border border-border bg-card/65 px-[19px] py-[15px] max-[680px]:flex-col max-[680px]:items-stretch max-[680px]:gap-[15px]">
        <div className="flex items-center gap-2 max-[680px]:justify-between" aria-label="登分步驟">
          <span className={`text-[11px] font-bold max-[680px]:text-[0] ${stage === "paper" ? "text-foreground" : "text-muted-foreground"}`}>
            <b className={`mr-1.5 inline-grid size-[23px] place-items-center rounded-full text-[11px] ${stage === "paper" ? "bg-primary text-primary-foreground" : "bg-accent text-accent-foreground"}`}>1</b>掃紙本 QR
          </span>
          <i className="h-px w-[34px] bg-border" />
          <span className={`text-[11px] font-bold max-[680px]:text-[0] ${stage === "score" ? "text-foreground" : "text-muted-foreground"}`}>
            <b className={`mr-1.5 inline-grid size-[23px] place-items-center rounded-full text-[11px] ${stage === "score" ? "bg-primary text-primary-foreground" : stage === "success" || stage === "pending" ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`}>2</b>掃成績條碼
          </span>
          <i className="h-px w-[34px] bg-border" />
          <span className={`text-[11px] font-bold max-[680px]:text-[0] ${stage === "success" || stage === "pending" ? "text-foreground" : "text-muted-foreground"}`}>
            <b className={`mr-1.5 inline-grid size-[23px] place-items-center rounded-full text-[11px] ${stage === "success" || stage === "pending" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>3</b>完成
          </span>
        </div>
        <label htmlFor="presenter-mode" className="flex items-center gap-2 text-[10px] text-muted-foreground">
          <Switch id="presenter-mode" checked={presenter} onCheckedChange={setPresenter} />
          投影隱私模式
        </label>
      </div>

      <section className="min-h-[430px] rounded-xl border border-border bg-card p-[38px] shadow-sm max-[680px]:px-[19px] max-[680px]:py-[25px]">
        {stage === "paper" && <><p className="eyebrow">READY FOR PAPER</p><h2 className="m-0 mb-1 font-heading text-[30px]">掃描學生考卷 QR Code</h2><p className="text-muted-foreground">掃描槍請設定 Enter suffix；也可直接輸入 token 或完整網址。</p></>}
        {stage === "score" && paper && (
          <div className="sensitive -mx-[15px] -mt-[15px] mb-[30px] grid grid-cols-3 gap-px overflow-hidden rounded-xl bg-border max-[680px]:grid-cols-1">
            <div className="flex flex-col bg-secondary p-[15px]"><span className="text-[11px] text-muted-foreground">學生</span><strong className="my-1">{paper.student.displayName}</strong><small className="text-[11px] text-muted-foreground">{paper.student.studentId}</small></div>
            <div className="flex flex-col bg-secondary p-[15px]"><span className="text-[11px] text-muted-foreground">評量</span><strong className="my-1">{paper.assessment.title}</strong><small className="text-[11px] text-muted-foreground">{paper.assessment.paperMaxScore === paper.assessment.maxScore ? `滿分 ${paper.assessment.maxScore}` : `紙本 ${paper.assessment.paperMaxScore} 分 → 系統 ${paper.assessment.maxScore} 分制`}</small></div>
            <div className="flex flex-col bg-secondary p-[15px]"><span className="text-[11px] text-muted-foreground">目前成績</span><strong className="my-1">{paper.grade.score ?? "未登分"}</strong><small className="text-[11px] text-muted-foreground">版本 v{paper.grade.version}{paper.grade.locked ? " · 已鎖定" : ""}</small></div>
          </div>
        )}
        {stage === "score" && <><p className="eyebrow">PAPER LOCKED</p><h2 className="m-0 mb-1 font-heading text-[30px]">接著掃描 A4 成績條碼</h2></>}
        {stage === "success" && paper && <div className="flex min-h-[310px] flex-col items-center justify-center text-center"><span className="grid size-[55px] place-items-center rounded-full bg-brand text-[24px] text-white">✓</span><p className="mb-[5px] text-muted-foreground">成績已安全寫入</p><strong className="sensitive font-heading text-[51px]">{paper.grade.score} / {paper.assessment.maxScore}</strong><small className="text-muted-foreground">{paper.assessment.paperMaxScore === paper.assessment.maxScore ? "" : `紙本分數已按 ${paper.assessment.maxScore / paper.assessment.paperMaxScore} 倍換算 · `}已建立 audit event · 版本 v{paper.grade.version}{paper.grade.locked ? " · 已鎖定" : ""}</small></div>}
        {stage === "pending" && paper && <div className="flex min-h-[310px] flex-col items-center justify-center text-center"><span className="grid size-[55px] place-items-center rounded-full bg-warning text-[24px] text-white">⌛</span><p className="mb-[5px] text-muted-foreground">改分已送交老師審核</p><strong className="sensitive font-heading text-[51px]">{approvalRequest?.requestedScore} / {paper.assessment.maxScore}</strong><small className="text-muted-foreground">原成績仍為 {paper.grade.score} 分 · grade v{paper.grade.version} 未變更</small></div>}

        {stage !== "success" && stage !== "pending" && (
          <form className="mt-[60px] max-[680px]:mt-10" onSubmit={onScan}>
            <label htmlFor="wedge-input" className="mb-[7px] block text-[10px] text-muted-foreground">{stage === "paper" ? "紙本 QR 輸入" : "成績 Code128 輸入"}</label>
            <InputGroup className="h-auto bg-white p-[5px]">
              <InputGroupAddon className="ps-0">
                <span className="grid size-[39px] place-items-center text-[24px] text-brand">⌁</span>
              </InputGroupAddon>
              <InputGroupInput
                ref={inputRef}
                id="wedge-input"
                autoComplete="off"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={stage === "paper" ? "紙本短碼或完整網址" : `PGSCORE:8（0–${paper?.assessment.paperMaxScore ?? 10}）`}
                disabled={busy || pendingScore !== null}
                style={{ minHeight: "2.75rem" }}
              />
              <BrandButton type="submit" className="ms-auto min-h-11" disabled={busy || pendingScore !== null}>{busy ? "處理中" : "送出"}</BrandButton>
            </InputGroup>
          </form>
        )}

        {pendingScore !== null && paper && (
          <div role="alertdialog" aria-label="確認覆寫成績" className="mt-[30px] rounded-xl border border-[#eacb9d] bg-[#fff6e7] p-[19px] text-foreground">
            <strong>此紙本已登分，確認覆寫？</strong>
            <p className="sensitive text-[#79613f]">目前 {paper.grade.score} 分 → 新分數 {pendingScore} 分</p>
            <Field className="mb-[13px] mt-3">
              <FieldLabel htmlFor="overwrite-reason" className="text-[10px] font-bold text-[#79613f]">覆寫原因</FieldLabel>
              <Textarea id="overwrite-reason" value={overwriteReason} onChange={(event) => setOverwriteReason(event.target.value)} minLength={3} maxLength={240} placeholder="例如：紙本複核後發現輸入錯誤" />
            </Field>
            <div className="flex flex-wrap gap-2.5"><Button variant="destructive" className="min-h-11" onClick={() => saveScore(pendingScore, true)} disabled={busy}>明確確認覆寫</Button><Button variant="ghost" className="min-h-11" onClick={() => setPendingScore(null)}>取消</Button></div>
          </div>
        )}
        {message && <Alert variant="error" className="mt-5 border-destructive/32 bg-[#fae4e1]"><AlertDescription className="text-destructive-foreground">{message}</AlertDescription></Alert>}
        {(stage === "success" || stage === "pending") && <Button className="mt-8 min-h-11 w-full" onClick={reset}>掃描下一份紙本</Button>}
      </section>

      <aside className="flex min-w-0 flex-col items-start rounded-xl border border-border bg-card p-[23px] max-[680px]:min-h-[145px]">
        {(stage === "paper" || stage === "score") && <CameraScanner mode={stage} disabled={busy || pendingScore !== null} onScan={processScan} />}
        <span className="mt-[13px] text-[11px] text-muted-foreground">紙本短碼在學生紙本右上角</span><code className="mb-[12px] mt-[4px] break-all text-[11px] tracking-[.07em] text-foreground">PGD:…</code>
        <span className="mt-[13px] text-[11px] text-muted-foreground">成績條碼測試</span><code className="mb-[12px] mt-[4px] break-all text-[11px] tracking-[.07em] text-foreground">PGSCORE:8</code>
        <Link href="/ta/score-sheet" className="mt-auto text-[11px] font-extrabold text-brand">開啟 1–10 分 A4 Code128 表 →</Link>
      </aside>
    </div>
  );
}
