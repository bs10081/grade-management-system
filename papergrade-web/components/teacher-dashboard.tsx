"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { useLiveDashboard } from "@/hooks/use-live-dashboard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "./empty-state";

type BonusSummary = {
  total: number;
  semester: number;
  interaction: number;
  assessment: number;
  byCategory: { category: string; label: string; points: number }[];
  notCounted: { assessmentId: string; bonusIds: string[]; state: "pending" | "excused" }[];
  recorded: number;
};

type Dashboard = {
  course: { id: string; name: string; term: string };
  calculatedAt: string;
  assessmentCount: number;
  summary: { students: number; critical: number; watch: number; onTrack: number; openDiscrepancies: number; pendingGradeChanges: number };
  students: {
    student: { id: string; displayName: string; studentId?: string };
    overall: number | null;
    overallBeforeCap: number | null;
    capped: boolean;
    bonusSummary: BonusSummary;
    attendance: { absent: number; late: number; leave: number; events: number; lastDate: string | null; ambiguousDates: string[] };
    missingCount: number;
    bypassedCount: number;
    risk: "critical" | "watch" | "on_track";
    reasons: string[];
    results: { assessmentId: string; title: string; score: number | null; maxScore: number; state: string }[];
    categories: { category: string; label: string; score: number | null; bonusScore: number | null; weight: number }[];
    totalWeight: number;
  }[];
};
type Course = { id: string; name: string; term: string };
type BonusRow = {
  id: string; date: string; target: string; pointsPaper: number; pointsSystem: number;
  paperMaxScore?: number; systemMaxScore?: number; assessmentId?: string; assessmentTitle: string | null;
  reason: string; status: string; recordedByName: string; revokedByName: string | null;
  revokeReason?: string; pending: boolean; version: number;
};

const riskLabel = { critical: "高風險", watch: "需關注", on_track: "穩定" };
const riskBadge = { critical: "error", watch: "warning", on_track: "success" } as const;
const targetLabel: Record<string, string> = { semester: "學期總分", assessment: "指定評量", interaction: "課堂互動" };

type SortKey = "studentId" | "name" | "overall" | "bonus" | "absent" | "missing";

function fmt(value: number | null): string {
  return value == null ? "—" : String(value);
}

/**
 * 老師／助教 Dashboard：全班各週成績＋加分＋出缺勤，每 5 秒自動更新。
 *
 * 分數一律取自 `calculateStudentCourseGrade`（系統唯一公式）：這裡不另算總分，
 * 只呈現原始／加分／採計與封頂前。未公布成績只在本畫面可見。
 */
export function TeacherDashboard() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [filter, setFilter] = useState<"all" | Dashboard["students"][number]["risk"]>("all");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("studentId");
  const [sortDesc, setSortDesc] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items); setCourseId(items[0]?.id ?? "");
    }).catch((reason: Error) => setLoadError(reason.message));
  }, []);

  const url = courseId ? `/api/teacher/dashboard?courseId=${encodeURIComponent(courseId)}` : null;
  const { data, fetchedAt, error, stale, loading, live, refresh } = useLiveDashboard<Dashboard>(url);

  const rows = useMemo(() => {
    if (!data) return [];
    const needle = search.trim().toLowerCase();
    const filtered = (filter === "all" ? data.students : data.students.filter((s) => s.risk === filter))
      .filter((s) => !needle
        || s.student.displayName.toLowerCase().includes(needle)
        || (s.student.studentId ?? "").toLowerCase().includes(needle));
    const dir = sortDesc ? -1 : 1;
    return filtered.slice().sort((a, b) => {
      switch (sortKey) {
        case "name": return dir * a.student.displayName.localeCompare(b.student.displayName, "zh-TW");
        case "overall": return dir * ((a.overall ?? -1) - (b.overall ?? -1));
        case "bonus": return dir * (a.bonusSummary.total - b.bonusSummary.total);
        case "absent": return dir * (a.attendance.absent - b.attendance.absent);
        case "missing": return dir * (a.missingCount - b.missingCount);
        default: return dir * (a.student.studentId ?? "").localeCompare(b.student.studentId ?? "");
      }
    });
  }, [data, filter, search, sortKey, sortDesc]);

  const detail = detailId ? data?.students.find((s) => s.student.id === detailId) ?? null : null;
  const assessments = data?.students[0]?.results ?? [];

  if (loadError) return <EmptyState title="老師權限限定" message={loadError} />;
  if (!data && !error) {
    return <div className="grid grid-cols-3 gap-3.5"><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /></div>;
  }
  if (!data) return <EmptyState title="無法載入 Dashboard" message={error ?? "請稍後再試"} />;

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDesc((current) => !current);
    else { setSortKey(key); setSortDesc(key === "overall" || key === "bonus" || key === "absent" || key === "missing"); }
  }
  const sortMark = (key: SortKey) => (sortKey === key ? (sortDesc ? " ▼" : " ▲") : "");

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3">
        <Field className="gap-1">
          <FieldLabel className="text-[10px] font-bold text-muted-foreground">目前課程</FieldLabel>
          <Select aria-label="目前課程" items={courses.map((c) => ({ label: `${c.term}｜${c.name}`, value: c.id }))} value={courseId} onValueChange={(value) => setCourseId(value ?? "")}>
            <SelectTrigger size="sm" className="w-auto min-w-[220px]"><SelectValue /></SelectTrigger>
            <SelectPopup>{courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.term}｜{c.name}</SelectItem>)}</SelectPopup>
          </Select>
        </Field>
        <div className="flex items-center gap-3">
          <span className="text-[11px] text-muted-foreground" data-testid="dashboard-updated">
            {stale ? "⚠ 自動更新失敗，資料可能過期" : live ? "自動更新中（每 5 秒）" : "背景暫停"}
            {" · "}最後更新 {fetchedAt ? new Date(fetchedAt).toLocaleTimeString("zh-TW") : "—"}
          </span>
          <Button size="sm" variant="outline" onClick={refresh}>立即更新</Button>
        </div>
      </div>

      {error ? (
        <div className="mb-4 rounded-xl border border-warning bg-warning/10 px-4 py-2.5 text-sm text-warning-foreground">
          更新失敗：{error}（保留最後成功資料，稍後自動退避重試）
        </div>
      ) : null}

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
          <strong className="my-[9px] block font-heading text-[38px] text-brand">{data.summary.onTrack}</strong>
          <small className="block text-[10px] text-muted-foreground">目前無明顯風險</small>
        </button>
      </section>

      <section className="mt-4 rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">LIVE CLASS BOARD</p>
            <h2 className="m-0 font-heading text-[28px] font-medium tracking-[-.025em]">全班各週成績</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="搜尋姓名或學號" placeholder="姓名／學號" value={search} onChange={(event) => setSearch(event.target.value)} className="w-[190px]" />
            <span className="text-[11px] text-muted-foreground">{rows.length}／{data.students.length} 人</span>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead><button type="button" onClick={() => toggleSort("name")}>學生{sortMark("name")}</button></TableHead>
              <TableHead><button type="button" onClick={() => toggleSort("studentId")}>學號{sortMark("studentId")}</button></TableHead>
              {assessments.map((assessment) => (
                <TableHead key={assessment.assessmentId} className="whitespace-nowrap">{assessment.title}</TableHead>
              ))}
              <TableHead><button type="button" onClick={() => toggleSort("bonus")}>加分{sortMark("bonus")}</button></TableHead>
              <TableHead><button type="button" onClick={() => toggleSort("absent")}>出缺勤{sortMark("absent")}</button></TableHead>
              <TableHead><button type="button" onClick={() => toggleSort("missing")}>缺漏{sortMark("missing")}</button></TableHead>
              <TableHead><button type="button" onClick={() => toggleSort("overall")}>總成績{sortMark("overall")}</button></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.student.id}>
                <TableCell>
                  <button type="button" className="text-left font-semibold hover:underline" onClick={() => setDetailId(row.student.id)}>
                    {row.student.displayName}
                  </button>
                </TableCell>
                <TableCell className="font-mono text-[12px]">{row.student.studentId}</TableCell>
                {row.results.map((result) => (
                  <TableCell key={result.assessmentId} className="whitespace-nowrap">
                    {result.state === "excused" ? <Badge variant="outline" size="sm">免計</Badge>
                      : result.score == null ? <span className="text-muted-foreground">—</span>
                        : <span>{result.score}<small className="text-muted-foreground">/{result.maxScore}</small></span>}
                  </TableCell>
                ))}
                <TableCell className="whitespace-nowrap">
                  {row.bonusSummary.total > 0
                    ? <Badge variant="success" size="sm">+{row.bonusSummary.total}</Badge>
                    : row.bonusSummary.notCounted.length ? <Badge variant="warning" size="sm">待採計</Badge>
                      : <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {row.attendance.absent ? <Badge variant="error" size="sm">缺 {row.attendance.absent}</Badge> : null}{" "}
                  {row.attendance.late ? <Badge variant="warning" size="sm">遲 {row.attendance.late}</Badge> : null}{" "}
                  {row.attendance.leave ? <Badge variant="outline" size="sm">假 {row.attendance.leave}</Badge> : null}
                  {row.attendance.ambiguousDates.length ? <Badge variant="warning" size="sm">歧義 {row.attendance.ambiguousDates.length}</Badge> : null}
                </TableCell>
                <TableCell>{row.missingCount ? <Badge variant="warning" size="sm">{row.missingCount} 筆</Badge> : "—"}</TableCell>
                <TableCell>
                  <strong className="font-heading text-xl">{fmt(row.overall)}{row.overall != null && "%"}</strong>
                  {row.capped ? <small className="block text-[10px] text-warning-foreground">封頂前 {fmt(row.overallBeforeCap)}</small> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <section className="mt-4 grid grid-cols-[1fr_160px_160px] items-center gap-3 rounded-xl border border-border bg-card p-5 max-[680px]:grid-cols-2">
        <div className="max-[680px]:col-span-2">
          <p className="eyebrow">DATA INTEGRITY</p>
          <h2 className="m-0 font-heading text-2xl">資料品質待辦</h2>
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
              <TableRow key={`risk-${row.student.id}`}>
                <TableCell>
                  <strong>{row.student.displayName}</strong>
                  <small className="block text-muted-foreground">{row.student.studentId}</small>
                </TableCell>
                <TableCell>
                  <strong className="font-heading text-xl">{fmt(row.overall)}{row.overall != null && "%"}</strong>
                </TableCell>
                <TableCell>{row.missingCount ? <Badge variant="warning" size="sm">{row.missingCount} 筆</Badge> : "—"}</TableCell>
                <TableCell><Badge variant={riskBadge[row.risk]} size="sm">{riskLabel[row.risk]}</Badge></TableCell>
                <TableCell className="whitespace-normal leading-normal">{row.reasons.length ? row.reasons.join("；") : "目前無預警"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <StudentDetailSheet courseId={courseId} student={detail} onClose={() => setDetailId(null)} onChanged={refresh} />
    </div>
  );
}

/** 個人明細：分類分解＋加分來源（含未採計原因）＋出缺勤。只在本畫面出現，不影響學生端。 */
function StudentDetailSheet({ courseId, student, onClose, onChanged }: {
  courseId: string;
  student: Dashboard["students"][number] | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [history, setHistory] = useState<BonusRow[] | null>(null);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<{ id: string; version: number; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(() => {
    if (!student || !courseId) return;
    apiFetch<BonusRow[]>(`/api/teacher/bonuses?courseId=${encodeURIComponent(courseId)}&studentUserId=${encodeURIComponent(student.student.id)}`)
      .then(setHistory)
      .catch((reason: Error) => setError(reason.message));
  }, [courseId, student?.student.id]);

  // 注意：依賴學生 id 而非整個物件——Dashboard 每 5 秒輪詢會換新物件，
  // 若依賴物件本身，撤銷表單會在輪詢間隔被重置。
  useEffect(() => {
    setHistory(null); setError(""); setRevoking(null);
    loadHistory();
  }, [loadHistory]);

  async function confirmRevoke() {
    if (!revoking) return;
    if (revoking.reason.trim().length < 3) { setError("撤銷原因至少 3 個字。"); return; }
    setBusy(true); setError("");
    try {
      await apiFetch(`/api/teacher/bonuses/${revoking.id}`, {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ expectedVersion: revoking.version, reason: revoking.reason.trim() }),
      });
      setRevoking(null);
      loadHistory();
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={Boolean(student)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetPopup side="right" className="w-[92vw] max-w-[520px] overflow-y-auto">
        <SheetHeader><SheetTitle>{student?.student.displayName ?? ""}・成績明細</SheetTitle></SheetHeader>
        {student ? (
          <div className="grid gap-4 px-5 pb-6">
            <div className="flex items-baseline gap-3">
              <strong className="font-heading text-[34px]">{fmt(student.overall)}{student.overall != null && "%"}</strong>
              {student.capped ? <Badge variant="warning">封頂前 {fmt(student.overallBeforeCap)}</Badge> : null}
              {student.bonusSummary.total > 0 ? <Badge variant="success">加分 +{student.bonusSummary.total}</Badge> : null}
            </div>
            <p className="m-0 text-[11px] text-muted-foreground">學號 {student.student.studentId}・加權總和 {student.totalWeight}</p>

            <div>
              <p className="eyebrow">分類分解</p>
              <Table>
                <TableHeader><TableRow><TableHead>分類</TableHead><TableHead>分數</TableHead><TableHead>其中加分</TableHead><TableHead>權重</TableHead></TableRow></TableHeader>
                <TableBody>
                  {student.categories.map((category) => (
                    <TableRow key={category.category}>
                      <TableCell>{category.label}</TableCell>
                      <TableCell>{fmt(category.score)}</TableCell>
                      <TableCell>{category.bonusScore ? `+${category.bonusScore}` : "—"}</TableCell>
                      <TableCell>{category.weight}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div>
              <p className="eyebrow">加分來源（含撤銷歷史）</p>
              {error ? <p className="m-0 text-sm text-destructive-foreground">{error}</p> : null}
              {history && history.length === 0 ? <p className="m-0 text-sm text-muted-foreground">尚未有加分紀錄。</p> : null}
              {history ? (
                <div className="grid gap-2">
                  {history.map((item) => (
                    <div key={item.id} className="rounded-xl border border-border bg-accent/40 px-3.5 py-2.5 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong>{targetLabel[item.target] ?? item.target}</strong>
                        <span className="font-mono">+{item.pointsPaper}</span>
                        {item.assessmentTitle ? (
                          <span className="text-[11px] text-muted-foreground">
                            {item.assessmentTitle}（紙本 {item.paperMaxScore}→系統 {item.systemMaxScore}，入帳 +{item.pointsSystem}）
                          </span>
                        ) : null}
                        {item.status === "revoked" ? <Badge variant="error" size="sm">已撤銷</Badge> : null}
                        {item.pending && item.status === "active" ? <Badge variant="warning" size="sm">待採計</Badge> : null}
                        {item.status === "active" ? (
                          <Button size="sm" variant="ghost" type="button" disabled={busy} className="ml-auto"
                            onClick={() => setRevoking({ id: item.id, version: item.version, reason: "" })}>撤銷</Button>
                        ) : null}
                      </div>
                      <p className="m-0 mt-1 text-[11px] text-muted-foreground">
                        {item.date}・{item.recordedByName}・{item.reason}
                        {item.revokedByName ? `・撤銷：${item.revokedByName}（${item.revokeReason ?? ""}）` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              ) : null}
              {revoking ? (
                <div className="grid gap-2 rounded-xl border border-warning bg-warning/10 px-3.5 py-3">
                  <p className="m-0 text-sm">撤銷這筆加分？該生分數會立即回退（保留歷史與操作人）。</p>
                  <Field>
                    <FieldLabel htmlFor="bonus-revoke-reason">撤銷原因（至少 3 字）</FieldLabel>
                    <Input id="bonus-revoke-reason" value={revoking.reason} aria-label="撤銷原因"
                      onChange={(event) => setRevoking((current) => current && { ...current, reason: event.target.value })} />
                  </Field>
                  <div className="flex gap-2">
                    <Button size="sm" variant="ghost" type="button" onClick={() => setRevoking(null)}>取消</Button>
                    <Button size="sm" variant="destructive" type="button" disabled={busy || revoking.reason.trim().length < 3} onClick={() => void confirmRevoke()}>確認撤銷</Button>
                  </div>
                </div>
              ) : null}
              {student.bonusSummary.notCounted.length ? (
                <p className="m-0 text-[11px] text-warning-foreground">
                  有 {student.bonusSummary.notCounted.length} 筆加分因原始成績未登分／缺席／免計而尚未採計。
                </p>
              ) : null}
            </div>

            <div>
              <p className="eyebrow">出缺勤</p>
              <p className="m-0 text-sm">
                缺席 {student.attendance.absent}・遲到 {student.attendance.late}・請假 {student.attendance.leave}
                {student.attendance.lastDate ? `・最近 ${student.attendance.lastDate}` : ""}
              </p>
              {student.attendance.ambiguousDates.length ? (
                <p className="m-0 mt-1 text-[11px] text-warning-foreground">
                  {student.attendance.ambiguousDates.join("、")} 同日有多筆有效紀錄，請到學務操作明確處理。
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
