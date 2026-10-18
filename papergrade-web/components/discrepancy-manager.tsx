"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "./empty-state";

type Report = {
  id: string;
  physicalScore: number;
  systemScore: number;
  gradeVersion: number;
  note: string;
  status: "open" | "resolved" | "rejected";
  createdAt: string;
  resolutionNote?: string;
  student: { displayName?: string; studentId?: string };
  assessment: { title?: string; maxScore?: number; paperMaxScore?: number };
};

export function DiscrepancyManager() {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [error, setError] = useState("");

  async function load() {
    try { setReports(await apiFetch<Report[]>("/api/teacher/discrepancies")); }
    catch (reason) { setError((reason as Error).message); }
  }

  useEffect(() => { void load(); }, []);

  async function resolve(report: Report, resolution: "resolved" | "rejected") {
    const note = window.prompt(resolution === "resolved" ? "請輸入更正／核對結果" : "請輸入駁回原因");
    if (!note || note.trim().length < 3) return;
    try {
      await apiFetch(`/api/teacher/discrepancies/${report.id}`, {
        method: "PATCH",
        body: JSON.stringify({ resolution, resolutionNote: note.trim() }),
      });
      await load();
    } catch (reason) { setError((reason as Error).message); }
  }

  if (error) return <EmptyState title="無法載入成績差異" message={error} />;
  if (!reports) return <div className="grid grid-cols-3 gap-3.5"><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /></div>;

  return (
    <section className="mt-4 rounded-xl border border-border bg-card p-6">
      <div className="mb-5 flex items-end justify-between gap-[30px]">
        <div>
          <p className="eyebrow">DATA QUALITY</p>
          <h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">學生差異回報</h2>
        </div>
        <span className="text-muted-foreground">{reports.filter((item) => item.status === "open").length} 件待處理</span>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>學生／評量</TableHead>
            <TableHead>紙本</TableHead>
            <TableHead>系統</TableHead>
            <TableHead>狀態</TableHead>
            <TableHead>說明／處理</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {reports.map((report) => (
            <TableRow key={report.id}>
              <TableCell>
                <strong>{report.student.displayName}</strong>
                <small className="block text-muted-foreground">{report.student.studentId} · {report.assessment.title}</small>
              </TableCell>
              <TableCell>
                <strong className="font-heading text-xl">{report.physicalScore}</strong>
                <small className="block text-muted-foreground">／ {report.assessment.paperMaxScore ?? report.assessment.maxScore}</small>
              </TableCell>
              <TableCell>
                {report.systemScore}
                <small className="block text-muted-foreground">／ {report.assessment.maxScore} · grade v{report.gradeVersion}</small>
              </TableCell>
              <TableCell>
                <Badge variant={report.status === "open" ? "warning" : "success"} size="sm">{report.status}</Badge>
              </TableCell>
              <TableCell className="whitespace-normal leading-normal">
                {report.note || "未填說明"}
                {report.status === "open" ? (
                  <div className="mt-2 flex flex-wrap gap-2.5">
                    <Button size="sm" onClick={() => resolve(report, "resolved")}>已更正／已核對</Button>
                    <Button variant="ghost" size="sm" onClick={() => resolve(report, "rejected")}>駁回</Button>
                  </div>
                ) : (
                  <small className="block text-muted-foreground">{report.resolutionNote}</small>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
