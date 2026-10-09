"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PaperView } from "./student-portal";
import { EmptyState } from "./empty-state";

export function PaperLookup({ token }: { token: string }) {
  const [paper, setPaper] = useState<PaperView | null>(null);
  const [physical, setPhysical] = useState("");
  const [error, setError] = useState("");
  const [reportNote, setReportNote] = useState("");
  const [reportMessage, setReportMessage] = useState("");
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    apiFetch<PaperView>(`/api/papers/resolve?token=${encodeURIComponent(token)}`)
      .then(setPaper)
      .catch((reason: Error) => setError(reason.message));
  }, [token]);

  // 紙上分數是紙本尺度（學習單印 10 分），系統成績是成績簿尺度（100 分制）；
  // 比對前先把紙本分數換算成系統尺度，和伺服端 `createDiscrepancyReport` 同一個規則。
  const systemOfPhysical = (paperScore: number) =>
    paperScore * (paper!.assessment.maxScore / paper!.assessment.paperMaxScore);
  const comparison = useMemo(() => {
    if (!paper || physical === "" || paper.grade.score == null) return null;
    const value = Number(physical);
    if (!Number.isFinite(value)) return null;
    return systemOfPhysical(value) === paper.grade.score ? "match" : "mismatch";
  }, [paper, physical]);

  if (error) return <EmptyState title="無法開啟這份紙本" message={`${error} 請確認登入身分與紙本 ownership。`} />;
  if (!paper) return <div className="grid min-h-[350px] place-items-center text-muted-foreground">正在安全地核對紙本 ownership…</div>;

  async function reportMismatch() {
    setReporting(true); setReportMessage("");
    try {
      await apiFetch("/api/student/discrepancies", {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ token, physicalScore: Number(physical), note: reportNote.trim() }),
      });
      setReportMessage("已建立差異回報；老師可在預警與差異清單中追蹤處理。此操作不會直接改分。");
    } catch (reason) {
      setReportMessage((reason as Error).message);
    } finally { setReporting(false); }
  }

  return (
    <article className="rounded-xl border border-border bg-card p-[38px] shadow-sm max-[680px]:p-[23px]">
      <div className="flex items-start justify-between gap-5 border-b border-border pb-[26px] max-[680px]:flex-col">
        <div><p className="eyebrow">VERIFIED PAPER</p><h1 className="m-0 font-heading text-[36px] max-[680px]:text-[29px]">{paper.assessment.title}</h1></div>
        <Badge variant="success">✓ 本人資料</Badge>
      </div>
      <div className="grid grid-cols-3 py-[30px] max-[680px]:grid-cols-1 max-[680px]:py-0">
        <div className="flex flex-col border-r border-border px-5 first:pl-0 last:border-0 max-[680px]:border-b max-[680px]:border-border max-[680px]:border-r-0 max-[680px]:px-0 max-[680px]:py-3"><span className="text-[10px] text-muted-foreground">學生</span><strong className="mb-[2px] mt-[7px]">{paper.student.displayName}</strong><small className="text-muted-foreground">{paper.student.studentId}</small></div>
        <div className="flex flex-col border-r border-border px-5 first:pl-0 last:border-0 max-[680px]:border-b max-[680px]:border-border max-[680px]:border-r-0 max-[680px]:px-0 max-[680px]:py-3"><span className="text-[10px] text-muted-foreground">課程</span><strong className="mb-[2px] mt-[7px]">{paper.course.name}</strong><small className="text-muted-foreground">{paper.course.term}</small></div>
        <div className="flex flex-col border-r border-border px-5 first:pl-0 last:border-0 max-[680px]:border-b max-[680px]:border-border max-[680px]:border-r-0 max-[680px]:px-0 max-[680px]:py-3"><span className="text-[10px] text-muted-foreground">系統成績</span><strong className="mb-[2px] mt-[7px] font-heading text-[30px]">{paper.grade.state === "not_published" ? "尚未公布" : paper.grade.score ?? "尚未登記"}</strong><small className="text-muted-foreground">{paper.grade.state === "published" && paper.grade.publishedAt ? `公布於 ${new Date(paper.grade.publishedAt).toLocaleString("zh-TW")}` : `滿分 ${paper.assessment.maxScore}`}</small></div>
      </div>
      {paper.permissions.isOwner && paper.grade.state === "not_published" ? (
        <section className="rounded-xl bg-secondary p-6">
          <Alert variant="default"><AlertDescription>老師尚未公布此評量成績。系統不會透露是否已登分；公布後才能進行紙本比對。</AlertDescription></Alert>
        </section>
      ) : paper.permissions.isOwner ? (
        <section className="grid gap-3 rounded-xl bg-secondary p-6">
          <Field>
            <FieldLabel htmlFor="physical-score">考卷上老師／助教寫的實體分數</FieldLabel>
            <div className="flex items-center gap-2.5"><Input id="physical-score" type="number" min="0" max={paper.assessment.paperMaxScore} value={physical} onChange={(event) => setPhysical(event.target.value)} placeholder="請輸入紙上分數" size="lg" className="w-[220px] font-heading text-[25px]" /><span>/ {paper.assessment.paperMaxScore}</span></div>
          </Field>
          {paper.grade.score == null && <Alert variant="default"><AlertDescription>系統尚未登記成績，暫時無法比對。</AlertDescription></Alert>}
          {comparison === "match" && <Alert variant="success"><AlertDescription>✓ 紙本與系統成績一致。</AlertDescription></Alert>}
          {comparison === "mismatch" && (
            <Alert variant="error">
              <AlertDescription>
                <p>! 分數不一致，請保留考卷並建立差異回報。</p>
                <Field>
                  <FieldLabel htmlFor="report-note">補充說明（選填）</FieldLabel>
                  <Textarea id="report-note" value={reportNote} onChange={(event) => setReportNote(event.target.value)} maxLength={240} placeholder="例如：紙本右上角紅字為 9 分" />
                </Field>
                <Button variant="destructive" onClick={reportMismatch} disabled={reporting}>{reporting ? "回報中" : "回報成績差異"}</Button>
              </AlertDescription>
            </Alert>
          )}
          {reportMessage && <Alert variant="default"><AlertDescription>{reportMessage}</AlertDescription></Alert>}
          <p className="text-[10px] text-muted-foreground">實體分數先在瀏覽器中比較；只有你按下「回報成績差異」時才建立唯讀回報事件，而且不會直接修改系統成績。</p>
        </section>
      ) : (
        <Alert variant="default"><AlertDescription>你以教學人員身分檢視此紙本；請至快速登分頁進行更新。</AlertDescription></Alert>
      )}
      <div className="mt-[22px] flex flex-wrap gap-2.5">
        <Button variant="outline" render={<Link href={paper.permissions.canWrite ? "/ta/scan" : "/student"} />}>返回{paper.permissions.canWrite ? "快速登分" : "我的成績"}</Button>
      </div>
    </article>
  );
}
