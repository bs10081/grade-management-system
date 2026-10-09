"use client";

import { FormEvent, useEffect, useState } from "react";
import { apiFetch, type ApiFailure } from "@/lib/client-api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "./empty-state";
import { useCurrentRole } from "@/lib/client-session";

type Course = { id: string; name: string; term: string };
type Weight = {
  id: string | null;
  category: "interaction" | "worksheet" | "assignment" | "midterm" | "final" | "workshop";
  label: string;
  weight: number;
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
};
type Configuration = {
  course: Course & { isLocked: boolean };
  weights: Weight[];
  configuredWeightTotal: number;
  normalizationRule: string;
};

export function GradebookManager() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [configuration, setConfiguration] = useState<Configuration | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [lastExport, setLastExport] = useState<{ id: string; checksum: string } | null>(null);
  const role = useCurrentRole();
  const isTeacher = role === "teacher";

  useEffect(() => {
    void apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items);
      setCourseId((current) => current || items[0]?.id || "");
    }).catch((cause: Error) => setError(cause.message));
  }, []);

  useEffect(() => {
    if (!courseId) return;
    void load(courseId);
  }, [courseId]);

  async function load(selectedCourseId = courseId) {
    setError(""); setMessage("");
    try {
      const value = await apiFetch<Configuration>(
        `/api/teacher/grade-configuration?courseId=${encodeURIComponent(selectedCourseId)}`,
      );
      setConfiguration(value);
      setDraft(Object.fromEntries(value.weights.map((item) => [item.category, String(item.weight)])));
      setReason("");
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!configuration) return;
    const weights = configuration.weights.map((item) => ({
      category: item.category,
      weight: Number(draft[item.category]),
      expectedVersion: item.version,
    }));
    if (weights.some((item) => !Number.isFinite(item.weight) || item.weight < 0 || item.weight > 100)) {
      setError("每個類別權重都必須介於 0 到 100。");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const updated = await apiFetch<Configuration>("/api/teacher/grade-configuration", {
        method: "PATCH",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ courseId, weights, reason }),
      });
      setConfiguration(updated);
      setDraft(Object.fromEntries(updated.weights.map((item) => [item.category, String(item.weight)])));
      setReason("");
      setMessage(`分類權重已更新；目前設定合計 ${updated.configuredWeightTotal}，總成績公式不強制以 100 為分母。`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function downloadExport() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/teacher/exports/course-grades", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ courseId }),
      });
      if (!response.ok) {
        const payload = await response.json() as ApiFailure;
        throw new Error(payload.error?.message ?? "匯出失敗");
      }
      const disposition = response.headers.get("content-disposition") ?? "";
      const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/)?.[1];
      const filename = encoded ? decodeURIComponent(encoded) : "papergrade-grades.csv";
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
      URL.revokeObjectURL(url);
      const exported = {
        id: response.headers.get("x-papergrade-export-id") ?? "",
        checksum: response.headers.get("x-papergrade-export-sha256") ?? "",
      };
      setLastExport(exported);
      setMessage("已建立 CSV 與稽核快照；檔案使用 UTF-8 BOM，可直接由 Excel 開啟。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error && courses.length === 0) return <EmptyState title="無法載入成績簿設定" message={error} />;
  if (!configuration) return <div className="grid grid-cols-3 gap-3.5"><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /></div>;

  const courseItems = courses.map((course) => ({ label: `${course.name} · ${course.term}`, value: course.id }));

  return <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(280px,.75fr)] items-start gap-4 max-[1000px]:grid-cols-1">
    <section className="rounded-xl border border-border bg-card p-6">
      <div className="mb-5 flex items-end justify-between gap-[30px]"><div><p className="eyebrow">CATEGORY FORMULA</p><h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">分類權重</h2></div><Badge variant={configuration.course.isLocked ? "error" : "success"} size="sm">{configuration.course.isLocked ? "課程已鎖定" : isTeacher ? "可變更" : "僅供檢視"}</Badge></div>
      <Field className="mt-[18px] gap-1.5">
        <FieldLabel className="text-[10px] font-bold text-muted-foreground">課程</FieldLabel>
        <Select aria-label="課程" disabled={busy} items={courseItems} value={courseId} onValueChange={(value) => setCourseId(value ?? "")}>
          <SelectTrigger size="sm" className="w-auto min-w-[220px]"><SelectValue /></SelectTrigger>
          <SelectPopup>{courseItems.map((course) => <SelectItem key={course.value} value={course.value}>{course.label}</SelectItem>)}</SelectPopup>
        </Select>
      </Field>
      <form onSubmit={save} className="mt-5 grid gap-4">
        <div className="grid grid-cols-3 gap-2.5 max-[680px]:grid-cols-2">{configuration.weights.map((item) => <Field key={item.category} className="gap-1.5 rounded-xl border border-border bg-accent p-3"><FieldLabel htmlFor={`weight-${item.category}`} className="flex w-full justify-between text-[10px] font-bold text-muted-foreground">{item.label}<small className="font-normal">{`v${item.version}`}</small></FieldLabel><Input id={`weight-${item.category}`} type="number" min="0" max="100" step="0.1" value={draft[item.category] ?? "0"} onChange={(event) => setDraft({ ...draft, [item.category]: event.target.value })} disabled={busy || configuration.course.isLocked || !isTeacher} /></Field>)}</div>
        <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 rounded-xl border border-border bg-secondary p-4"><span>設定權重合計</span><strong className="row-span-2 font-heading text-[34px] leading-none">{configuration.configuredWeightTotal}</strong><small className="text-muted-foreground">{configuration.normalizationRule}</small></div>
        {isTeacher && <>
          <Field className="gap-1.5">
            <FieldLabel htmlFor="weight-reason" className="text-[10px] font-bold text-muted-foreground">變更原因</FieldLabel>
            <Textarea id="weight-reason" value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={240} required placeholder="例如：依本學期課程大綱調整分類占比" disabled={busy || configuration.course.isLocked} />
          </Field>
          <Button type="submit" loading={busy} disabled={busy || configuration.course.isLocked}>{busy ? "處理中" : "儲存全部權重"}</Button>
        </>}
        {!isTeacher && <Alert variant="default"><AlertDescription>分類權重由老師設定；助教可檢視並使用同一套公式匯出。</AlertDescription></Alert>}
      </form>
    </section>

    <section className="sticky top-[100px] rounded-xl border border-border bg-card p-6 max-[1000px]:static">
      <div className="mb-5 flex items-end justify-between gap-[30px]"><div><p className="eyebrow">AUDITABLE EXPORT</p><h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">教師成績匯出</h2></div></div>
      <p className="text-[11px] text-muted-foreground">匯出內容包含六個分類分數、目前總成績、實際採計權重分母、缺漏、請假免計與原始考試低分旗標。</p>
      <ul className="mb-[22px] pl-[18px] text-[11px] text-muted-foreground"><li>UTF-8 BOM CSV，可直接以 Excel 開啟</li><li>避免試算表公式注入</li><li>每次匯出保存 SHA-256、權重版本與成績版本快照</li></ul>
      <Button variant="outline" type="button" onClick={downloadExport} disabled={busy}>建立並下載 CSV</Button>
      {lastExport && <div className="mt-[18px] grid gap-1 rounded-xl bg-accent p-3.5"><span className="text-[11px] text-muted-foreground">Export ID</span><code className="break-all text-[11px]">{lastExport.id}</code><span className="text-[11px] text-muted-foreground">SHA-256</span><code className="break-all text-[11px]">{lastExport.checksum}</code></div>}
      {message && <Alert variant="success" className="mt-4"><AlertDescription>{message}</AlertDescription></Alert>}
      {error && <Alert variant="error" className="mt-4"><AlertDescription>{error}</AlertDescription></Alert>}
    </section>
  </div>;
}
