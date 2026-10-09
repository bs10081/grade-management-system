"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { Badge } from "@/components/ui/badge";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "./empty-state";

type Dashboard = {
  course: { id: string; name: string; term: string };
  assessmentCount: number;
  summary: { students: number; critical: number; watch: number; onTrack: number; openDiscrepancies: number; pendingGradeChanges: number };
  students: {
    student: { id: string; displayName: string; studentId?: string };
    overall: number | null;
    missingCount: number;
    risk: "critical" | "watch" | "on_track";
    reasons: string[];
    results: { assessmentId: string; title: string; score: number | null; maxScore: number }[];
  }[];
};
type Course = { id: string; name: string; term: string };

const riskLabel = { critical: "高風險", watch: "需關注", on_track: "穩定" };
const riskBadge = { critical: "error", watch: "warning", on_track: "success" } as const;

export function TeacherDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [filter, setFilter] = useState<"all" | Dashboard["students"][number]["risk"]>("all");
  const [error, setError] = useState("");
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");

  useEffect(() => {
    apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items); setCourseId(items[0]?.id ?? "");
    }).catch((reason: Error) => setError(reason.message));
  }, []);
  useEffect(() => {
    if (!courseId) return;
    setData(null);
    apiFetch<Dashboard>(`/api/teacher/dashboard?courseId=${encodeURIComponent(courseId)}`)
      .then(setData).catch((reason: Error) => setError(reason.message));
  }, [courseId]);

  if (error) return <EmptyState title="老師權限限定" message={error} />;
  if (!data) return <div className="grid grid-cols-3 gap-3.5"><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /></div>;
  const rows = filter === "all" ? data.students : data.students.filter((student) => student.risk === filter);
  const courseItems = courses.map((course) => ({ label: `${course.term}｜${course.name}`, value: course.id }));

  return (
    <div>
      <div className="mb-4 flex items-end justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
        <Field className="gap-1">
          <FieldLabel className="text-[10px] font-bold text-muted-foreground">目前課程</FieldLabel>
          <Select aria-label="目前課程" items={courseItems} value={courseId} onValueChange={(value) => setCourseId(value ?? "")}>
            <SelectTrigger size="sm" className="w-auto min-w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {courseItems.map((course) => <SelectItem key={course.value} value={course.value}>{course.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </Field>
        <span>{data.course.term} · {data.course.name}</span>
      </div>
      <section className="grid grid-cols-4 gap-3 max-[1000px]:grid-cols-2">
        <button type="button" onClick={() => setFilter("all")} className={`rounded-xl border bg-card p-5 text-left ${filter === "all" ? "border-primary shadow-[inset_0_0_0_1px_var(--color-primary)]" : "border-border"}`}>
          <span className="block text-[10px] text-muted-foreground">修課人數</span>
          <strong className="my-[9px] block font-heading text-[38px]">{data.summary.students}</strong>
          <small className="block text-[10px] text-muted-foreground">{data.assessmentCount} 個評量</small>
        </button>
        <button type="button" onClick={() => setFilter("critical")} className={`rounded-xl border bg-card p-5 text-left ${filter === "critical" ? "border-primary shadow-[inset_0_0_0_1px_var(--color-primary)]" : "border-border"}`}>
          <span className="block text-[10px] text-muted-foreground">高風險預警</span>
          <strong className="my-[9px] block font-heading text-[38px] text-destructive-foreground">{data.summary.critical}</strong>
          <small className="block text-[10px] text-muted-foreground">低於 60% 或缺 2 筆</small>
        </button>
        <button type="button" onClick={() => setFilter("watch")} className={`rounded-xl border bg-card p-5 text-left ${filter === "watch" ? "border-primary shadow-[inset_0_0_0_1px_var(--color-primary)]" : "border-border"}`}>
          <span className="block text-[10px] text-muted-foreground">需要關注</span>
          <strong className="my-[9px] block font-heading text-[38px] text-warning-foreground">{data.summary.watch}</strong>
          <small className="block text-[10px] text-muted-foreground">低於 70% 或缺 1 筆</small>
        </button>
        <button type="button" onClick={() => setFilter("on_track")} className={`rounded-xl border bg-card p-5 text-left ${filter === "on_track" ? "border-primary shadow-[inset_0_0_0_1px_var(--color-primary)]" : "border-border"}`}>
          <span className="block text-[10px] text-muted-foreground">進度穩定</span>
          <strong className="my-[9px] block font-heading text-[38px] text-primary">{data.summary.onTrack}</strong>
          <small className="block text-[10px] text-muted-foreground">目前無明顯風險</small>
        </button>
      </section>

      <section className="mt-4 grid grid-cols-[1fr_160px_160px] items-center gap-3 rounded-xl border border-border bg-card p-5 max-[680px]:grid-cols-2">
        <div className="max-[680px]:col-span-2">
          <p className="eyebrow">DATA INTEGRITY</p>
          <h2 className="m-0 font-heading text-2xl">資料品質待辦</h2>
          <small className="text-muted-foreground">不改變學生學習風險分級；請依原始紙本、版本與 audit 個別核對。</small>
        </div>
        <Link href="/teacher/discrepancies" className="grid min-h-[76px] content-center rounded-xl border border-border bg-accent px-[15px] py-3">
          <strong className="font-heading text-[27px] leading-none text-warning-foreground">{data.summary.openDiscrepancies}</strong>
          <span className="text-[10px] text-muted-foreground">學生差異回報</span>
        </Link>
        <Link href="/teacher/governance" className="grid min-h-[76px] content-center rounded-xl border border-border bg-accent px-[15px] py-3">
          <strong className="font-heading text-[27px] leading-none text-warning-foreground">{data.summary.pendingGradeChanges}</strong>
          <span className="text-[10px] text-muted-foreground">待核准改分</span>
        </Link>
      </section>

      <section className="mt-4 rounded-xl border border-border bg-card p-6">
        <div className="mb-5 flex items-end justify-between gap-[30px]">
          <div>
            <p className="eyebrow">EARLY WARNING</p>
            <h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">學生風險清單</h2>
          </div>
          <span className="text-muted-foreground">依加權成績與缺漏即時計算</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>學生</TableHead>
              <TableHead>目前成績</TableHead>
              <TableHead>缺漏</TableHead>
              <TableHead>系統判定</TableHead>
              <TableHead>預警原因</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.student.id}>
                <TableCell>
                  <strong>{row.student.displayName}</strong>
                  <small className="block text-muted-foreground">{row.student.studentId}</small>
                </TableCell>
                <TableCell>
                  <strong className="font-heading text-xl">{row.overall ?? "—"}{row.overall != null && "%"}</strong>
                </TableCell>
                <TableCell>{row.missingCount ? <Badge variant="warning" size="sm">{row.missingCount} 筆</Badge> : "—"}</TableCell>
                <TableCell><Badge variant={riskBadge[row.risk]} size="sm">{riskLabel[row.risk]}</Badge></TableCell>
                <TableCell className="whitespace-normal leading-normal">{row.reasons.length ? row.reasons.join("；") : "目前無預警"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  );
}
