"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/client-api";
import { extractScannedToken } from "@/lib/scan-token";
import { ScanEngine } from "./scan-engine";
import { EmptyState } from "./empty-state";

export type PaperView = {
  paperId: string;
  paperVersion: number;
  token: string;
  course: { id: string; name: string; term: string };
  assessment: { id: string; title: string; category: string; maxScore: number; paperMaxScore: number };
  student: { id: string; displayName: string; studentId?: string };
  grade: { state: "draft" | "published" | "not_published"; score: number | null; status: string; version: number; updatedAt: string | null; updatedBy: string | null; locked: boolean; publishedAt: string | null };
  permissions: { canWrite: boolean; isOwner: boolean };
};

export function StudentPortal() {
  const router = useRouter();
  const [papers, setPapers] = useState<PaperView[] | null>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");

  useEffect(() => {
    apiFetch<PaperView[]>("/api/student/papers").then(setPapers).catch((reason: Error) => setError(reason.message));
  }, []);

  function open(token: string) {
    router.push(`/p/${encodeURIComponent(token)}`);
  }

  function submitManual(event: FormEvent) {
    event.preventDefault();
    const token = extractScannedToken(manual);
    if (token) open(token);
  }

  if (error) {
    return (
      <div className="student-grid">
        <EmptyState title="請先以學生身分登入" message={`${error} 登入後系統只會回傳你本人的紙本。`} />
        <div className="button-row"><Link className="button primary" href="/login?returnTo=%2Fstudent">前往登入</Link></div>
      </div>
    );
  }
  if (!papers) return <div className="skeleton-grid" aria-label="載入中"><span /><span /></div>;

  return (
    <div className="student-grid">
      <div className="student-side">
        <section className="panel student-identity">
          <p className="eyebrow">MY PAPER RECORD</p>
          <h2>{papers[0]?.student.displayName}</h2>
          <p className="muted">學號 {papers[0]?.student.studentId} · 系統只回傳此帳號本人擁有的紙本</p>
          <div className="security-note"><strong>隱私保護</strong><span>他人的有效 QR token 對此帳號也只會得到「找不到紙本」。</span></div>
        </section>
        <section className="panel student-scan">
          <p className="eyebrow">SCAN MY PAPER</p>
          <h3>掃自己的紙本 QR 看成績</h3>
          <p className="muted">對準考卷右上角的 QR；掃到後直接進入該紙本的核對頁。相機需要 HTTPS 或本機位置。</p>
          <ScanEngine
            formats={["qr_code"]}
            label="開啟相機掃我的 QR"
            accept={() => true}
            onScan={(raw) => {
              const token = extractScannedToken(raw);
              if (token) open(token);
            }}
          />
          <form className="student-manual" onSubmit={submitManual}>
            <label htmlFor="manual-token">紙本短碼（相機不可用時手動輸入）</label>
            <div className="comparison-input">
              <input
                id="manual-token"
                value={manual}
                onChange={(event) => setManual(event.target.value)}
                placeholder="Q5X9CV2JRLW"
                maxLength={80}
                autoComplete="off"
              />
              <button className="button secondary" type="submit" disabled={extractScannedToken(manual).length === 0}>開啟</button>
            </div>
          </form>
        </section>
      </div>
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
