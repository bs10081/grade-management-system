"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-api";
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
  if (!paper) return <div className="lookup-loading">正在安全地核對紙本 ownership…</div>;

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
    <article className="lookup-card">
      <div className="lookup-heading">
        <div><p className="eyebrow">VERIFIED PAPER</p><h1>{paper.assessment.title}</h1></div>
        <span className="verified-badge">✓ 本人資料</span>
      </div>
      <div className="lookup-meta">
        <div><span>學生</span><strong>{paper.student.displayName}</strong><small>{paper.student.studentId}</small></div>
        <div><span>課程</span><strong>{paper.course.name}</strong><small>{paper.course.term}</small></div>
        <div><span>系統成績</span><strong className="large-score">{paper.grade.state === "not_published" ? "尚未公布" : paper.grade.score ?? "尚未登記"}</strong><small>{paper.grade.state === "published" && paper.grade.publishedAt ? `公布於 ${new Date(paper.grade.publishedAt).toLocaleString("zh-TW")}` : `滿分 ${paper.assessment.maxScore}`}</small></div>
      </div>
      {paper.permissions.isOwner && paper.grade.state === "not_published" ? (
        <section className="comparison-box"><p className="notice neutral">老師尚未公布此評量成績。系統不會透露是否已登分；公布後才能進行紙本比對。</p></section>
      ) : paper.permissions.isOwner ? (
        <section className="comparison-box">
          <label htmlFor="physical-score">考卷上老師／助教寫的實體分數</label>
          <div className="comparison-input"><input id="physical-score" type="number" min="0" max={paper.assessment.paperMaxScore} value={physical} onChange={(event) => setPhysical(event.target.value)} placeholder="請輸入紙上分數" /><span>/ {paper.assessment.paperMaxScore}</span></div>
          {paper.grade.score == null && <p className="notice neutral">系統尚未登記成績，暫時無法比對。</p>}
          {comparison === "match" && <p className="notice success">✓ 紙本與系統成績一致。</p>}
          {comparison === "mismatch" && <div className="notice danger">
            <p>! 分數不一致，請保留考卷並建立差異回報。</p>
            <label htmlFor="report-note">補充說明（選填）</label>
            <textarea id="report-note" value={reportNote} onChange={(event) => setReportNote(event.target.value)} maxLength={240} placeholder="例如：紙本右上角紅字為 9 分" />
            <button className="button danger" onClick={reportMismatch} disabled={reporting}>{reporting ? "回報中" : "回報成績差異"}</button>
          </div>}
          {reportMessage && <p className="notice neutral">{reportMessage}</p>}
          <p className="privacy-copy">實體分數先在瀏覽器中比較；只有你按下「回報成績差異」時才建立唯讀回報事件，而且不會直接修改系統成績。</p>
        </section>
      ) : (
        <p className="notice neutral">你以教學人員身分檢視此紙本；請至快速登分頁進行更新。</p>
      )}
      <div className="button-row">
        <Link className="button secondary" href={paper.permissions.canWrite ? "/ta/scan" : "/student"}>返回{paper.permissions.canWrite ? "快速登分" : "我的成績"}</Link>
      </div>
    </article>
  );
}
