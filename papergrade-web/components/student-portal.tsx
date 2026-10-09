"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/client-api";
import { extractScannedToken } from "@/lib/scan-token";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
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
      <div className="grid grid-cols-[290px_1fr] items-start gap-[18px] max-[1000px]:grid-cols-1">
        <EmptyState title="請先以學生身分登入" message={`${error} 登入後系統只會回傳你本人的紙本。`} />
        <div className="flex flex-wrap gap-2.5"><Button render={<Link href="/login?returnTo=%2Fstudent" />}>前往登入</Button></div>
      </div>
    );
  }
  if (!papers) return <div className="grid grid-cols-[1fr_2fr] gap-[18px]" aria-label="載入中"><Skeleton className="h-[280px] rounded-xl" /><Skeleton className="h-[280px] rounded-xl" /></div>;

  return (
    <div className="grid grid-cols-[290px_1fr] items-start gap-[18px] max-[1000px]:grid-cols-1">
      <div className="grid content-start gap-[18px]">
        <section className="sticky top-[100px] rounded-xl border border-border bg-card p-7 max-[1000px]:static">
          <p className="eyebrow">MY PAPER RECORD</p>
          <h2 className="mt-10 font-heading text-[32px]">{papers[0]?.student.displayName}</h2>
          <p className="text-muted-foreground">學號 {papers[0]?.student.studentId} · 系統只回傳此帳號本人擁有的紙本</p>
          <div className="mt-7 grid gap-1 rounded-xl bg-accent p-[15px] text-[11px] text-accent-foreground"><strong>隱私保護</strong><span>他人的有效 QR token 對此帳號也只會得到「找不到紙本」。</span></div>
        </section>
        <section className="grid gap-[11px] rounded-xl border border-border bg-card p-[22px]">
          <p className="eyebrow">SCAN MY PAPER</p>
          <h3 className="m-0 font-heading text-[20px]">掃自己的紙本 QR 看成績</h3>
          <p className="text-muted-foreground">對準考卷右上角的 QR；掃到後直接進入該紙本的核對頁。相機需要 HTTPS 或本機位置。</p>
          <ScanEngine
            formats={["qr_code"]}
            label="開啟相機掃我的 QR"
            accept={() => true}
            onScan={(raw) => {
              const token = extractScannedToken(raw);
              if (token) open(token);
            }}
          />
          <form onSubmit={submitManual}>
            <Field>
              <FieldLabel htmlFor="manual-token" className="text-[11px] font-bold text-muted-foreground">紙本短碼（相機不可用時手動輸入）</FieldLabel>
              <div className="flex items-center gap-2.5">
                <Input
                  id="manual-token"
                  value={manual}
                  onChange={(event) => setManual(event.target.value)}
                  placeholder="Q5X9CV2JRLW"
                  maxLength={80}
                  autoComplete="off"
                  className="font-mono tracking-[.07em]"
                />
                <Button variant="outline" type="submit" disabled={extractScannedToken(manual).length === 0}>開啟</Button>
              </div>
            </Field>
          </form>
        </section>
      </div>
      <section className="grid grid-cols-2 gap-[14px] max-[680px]:grid-cols-1" aria-label="我的紙本成績">
        {papers.map((paper) => (
          <article className="rounded-xl border border-border bg-card p-[23px]" key={paper.paperId}>
            <div className="flex justify-between">
              <Badge variant="success" size="sm" className="uppercase">{paper.assessment.category}</Badge>
              <Badge variant={paper.grade.state === "not_published" || paper.grade.score == null ? "warning" : "success"} size="sm">
                {paper.grade.state === "not_published" ? "尚未公布" : paper.grade.score == null ? "尚未登記" : "已公布"}
              </Badge>
            </div>
            <h3 className="mb-1 mt-6 font-heading text-[21px]">{paper.assessment.title}</h3>
            <p className="m-0 text-[11px] text-muted-foreground">{paper.course.name} · {paper.course.term}</p>
            <div className="my-[22px] flex items-baseline gap-[7px]">
              <strong className="font-heading text-[44px]">{paper.grade.state === "not_published" ? "未公布" : paper.grade.score ?? "—"}</strong><span className="text-muted-foreground">{paper.grade.state === "not_published" ? "" : `/ ${paper.assessment.maxScore}`}</span>
            </div>
            <div className="mb-4 flex justify-between border-y border-border py-[11px] text-[10px] text-muted-foreground"><span>紙本短碼</span><code className="text-foreground tracking-[.07em]">{paper.token}</code></div>
            <Button variant="outline" className="w-full" render={<Link href={`/p/${paper.token}`} />}>掃描結果與紙本分數核對</Button>
          </article>
        ))}
      </section>
    </div>
  );
}
