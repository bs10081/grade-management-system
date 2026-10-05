"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";

export type PaperView = {
  paperId: string;
  paperVersion: number;
  token: string;
  course: { id: string; name: string; term: string };
  assessment: { id: string; title: string; category: string; maxScore: number };
  student: { id: string; displayName: string; studentId?: string };
  grade: { state: "draft" | "published" | "not_published"; score: number | null; status: string; version: number; updatedAt: string | null; updatedBy: string | null; locked: boolean; publishedAt: string | null };
  permissions: { canWrite: boolean; isOwner: boolean };
};

export function StudentPortal() {
  const [papers, setPapers] = useState<PaperView[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch<PaperView[]>("/api/student/papers").then(setPapers).catch((reason: Error) => setError(reason.message));
  }, []);

  if (error) return <EmptyState title="請先切換成學生身分" message={error} />;
  if (!papers) return <div className="skeleton-grid" aria-label="載入中"><span /><span /></div>;

  return (
    <div className="student-grid">
      <section className="panel student-identity">
        <p className="eyebrow">MY PAPER RECORD</p>
        <h2>{papers[0]?.student.displayName}</h2>
        <p className="muted">學號 {papers[0]?.student.studentId} · 系統只回傳此帳號本人擁有的紙本</p>
        <div className="security-note"><strong>隱私保護</strong><span>他人的有效 QR token 對此帳號也只會得到「找不到紙本」。</span></div>
      </section>
      <section className="paper-list" aria-label="我的紙本成績">
        {papers.map((paper) => (
          <article className="paper-card" key={paper.paperId}>
            <div className="paper-card-top">
              <span className="category-pill">{paper.assessment.category}</span>
              <span className={`grade-state ${paper.grade.state === "not_published" || paper.grade.score == null ? "missing" : "recorded"}`}>
                {paper.grade.state === "not_published" ? "尚未公布" : paper.grade.score == null ? "尚未登記" : "已公布"}
              </span>
            </div>
            <h3>{paper.assessment.title}</h3>
            <p>{paper.course.name} · {paper.course.term}</p>
            <div className="score-display">
              <strong>{paper.grade.state === "not_published" ? "未公布" : paper.grade.score ?? "—"}</strong><span>{paper.grade.state === "not_published" ? "" : `/ ${paper.assessment.maxScore}`}</span>
            </div>
            <div className="token-row"><span>紙本短碼</span><code>{paper.token}</code></div>
            <Link className="button secondary full" href={`/p/${paper.token}`}>掃描結果與紙本分數核對</Link>
          </article>
        ))}
      </section>
    </div>
  );
}
