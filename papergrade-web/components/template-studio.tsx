"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Template = {
  id: string; name: string; description: string; assessmentTitle: string; category: string;
  maxScore: number; paperMaxScore?: number; weight: number; riskThreshold: number; lessonDate?: string; version: number;
};
type Course = { id: string; name: string; term: string };

const initialForm = {
  name: "", description: "", assessmentTitle: "", category: "assignment",
  maxScore: 100, paperMaxScore: 10, weight: 10, riskThreshold: 60, lessonDate: "",
};

const categoryItems = [
  { label: "assignment", value: "assignment" },
  { label: "worksheet", value: "worksheet" },
  { label: "quiz", value: "quiz" },
  { label: "exam", value: "exam" },
];

export function TemplateStudio() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [form, setForm] = useState(initialForm);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");

  const load = useCallback(() => {
    if (!courseId) return Promise.resolve();
    return apiFetch<Template[]>(`/api/templates?courseId=${encodeURIComponent(courseId)}`).then(setTemplates);
  }, [courseId]);
  useEffect(() => {
    apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items); setCourseId((current) => current || items[0]?.id || "");
    }).catch((reason: Error) => setError(reason.message));
  }, []);
  useEffect(() => { load().catch((reason: Error) => setError(reason.message)); }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      await apiFetch<Template>("/api/templates", {
        method: "POST",
        body: JSON.stringify({ ...form, lessonDate: form.lessonDate || undefined, courseId }),
      });
      setForm(initialForm); setMessage("範本已建立，可立即套用。"); await load();
    } catch (reason) { setMessage((reason as Error).message); }
    finally { setBusy(false); }
  }

  async function apply(template: Template) {
    const title = window.prompt("這次評量的名稱", template.assessmentTitle);
    if (!title) return;
    setBusy(true); setMessage("");
    try {
      const result = await apiFetch<{ assessment: { title: string }; paperCount: number }>(`/api/templates/${template.id}/apply`, {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ expectedVersion: template.version, title }),
      });
      setMessage(`已建立「${result.assessment.title}」，並為 ${result.paperCount} 位學生產生 opaque paper token。`);
    } catch (reason) { setMessage((reason as Error).message); }
    finally { setBusy(false); }
  }

  if (error) return <EmptyState title="老師權限限定" message={error} />;
  if (!templates) return <div className="grid min-h-[350px] place-items-center text-muted-foreground">正在載入課程範本…</div>;

  return (
    <><div className="mb-4 flex items-end justify-between gap-4 rounded-xl border border-border bg-card/80 px-4 py-3">
      <Field className="gap-1">
        <FieldLabel className="text-[10px] font-bold text-muted-foreground">目前課程</FieldLabel>
        <Select aria-label="目前課程" items={courses.map((course) => ({ label: `${course.term}｜${course.name}`, value: course.id }))} value={courseId} onValueChange={(value) => { setTemplates(null); setCourseId(value ?? ""); }}>
          <SelectTrigger size="sm" className="min-w-[220px]"><SelectValue /></SelectTrigger>
          <SelectPopup>
            {courses.map((course) => <SelectItem key={course.id} value={course.id}>{course.term}｜{course.name}</SelectItem>)}
          </SelectPopup>
        </Select>
      </Field>
    </div><div className="grid grid-cols-[1.25fr_.75fr] items-start gap-4 max-[1000px]:grid-cols-1">
      <section className="grid gap-3">
        {templates.map((template) => (
          <article className="grid grid-cols-[50px_1fr_auto] items-center gap-[18px] rounded-2xl border border-border bg-card p-5 max-[680px]:grid-cols-[42px_1fr]" key={template.id}>
            <div className="grid h-[55px] w-[46px] place-items-center rounded-[4px_12px_12px_4px] bg-foreground font-heading text-xl text-white">T</div>
            <div className="grid min-w-0"><div className="flex items-center gap-2"><Badge variant="success" size="sm">{template.category}</Badge><small className="text-muted-foreground">v{template.version}</small></div><h3 className="mt-[7px] mb-[2px] font-heading text-xl font-medium">{template.name}</h3><p className="m-0 text-[11px] text-muted-foreground">{template.description}</p><dl className="m-0 mb-0 flex flex-wrap gap-4"><div className="flex gap-[5px] text-[11px]"><dt className="text-muted-foreground">預設標題</dt><dd className="m-0 font-extrabold">{template.assessmentTitle}</dd></div><div className="flex gap-[5px] text-[11px]"><dt className="text-muted-foreground">滿分</dt><dd className="m-0 font-extrabold">{template.maxScore}{template.paperMaxScore ? `（紙本 ${template.paperMaxScore} 分）` : ""}</dd></div><div className="flex gap-[5px] text-[11px]"><dt className="text-muted-foreground">權重</dt><dd className="m-0 font-extrabold">{template.weight}</dd></div><div className="flex gap-[5px] text-[11px]"><dt className="text-muted-foreground">預警線</dt><dd className="m-0 font-extrabold">{template.riskThreshold}</dd></div><div className="flex gap-[5px] text-[11px]"><dt className="text-muted-foreground">上課日期</dt><dd className="m-0 font-extrabold">{template.lessonDate ?? "未設定"}</dd></div></dl></div>
            <Button className="max-[680px]:col-span-full" disabled={busy} onClick={() => apply(template)}>套用範本</Button>
          </article>
        ))}
      </section>

      <form className="sticky top-[100px] grid gap-3 rounded-xl border border-border bg-card p-6 max-[1000px]:static" onSubmit={create}>
        <div><p className="eyebrow">NEW TEMPLATE</p><h2 className="m-0 font-heading text-[26px] font-medium">建立課程專屬範本</h2><p className="m-0 text-muted-foreground">將評量規則封裝成可重複套用的模組。</p></div>
        <Field><FieldLabel htmlFor="template-name">範本名稱</FieldLabel><Input id="template-name" required minLength={2} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：每週 10 分作業" /></Field>
        <Field><FieldLabel htmlFor="template-description">說明</FieldLabel><Textarea id="template-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="適用情境與登分方式" /></Field>
        <Field><FieldLabel htmlFor="template-assessment-title">預設評量標題</FieldLabel><Input id="template-assessment-title" required minLength={2} value={form.assessmentTitle} onChange={(event) => setForm({ ...form, assessmentTitle: event.target.value })} placeholder="例如：第 N 週作業" /></Field>
        <div className="grid grid-cols-2 gap-2.5"><Field><FieldLabel>類別</FieldLabel><Select aria-label="類別" items={categoryItems} value={form.category} onValueChange={(value) => setForm({ ...form, category: value ?? "assignment" })}><SelectTrigger size="sm"><SelectValue /></SelectTrigger><SelectPopup>{categoryItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></Field><Field><FieldLabel htmlFor="template-max-score">系統滿分</FieldLabel><Input id="template-max-score" type="number" min="1" value={form.maxScore} onChange={(event) => setForm({ ...form, maxScore: Number(event.target.value) })} /></Field><Field><FieldLabel htmlFor="template-paper-max-score">紙本滿分</FieldLabel><Input id="template-paper-max-score" type="number" min="1" max={form.maxScore} value={form.paperMaxScore} onChange={(event) => setForm({ ...form, paperMaxScore: Number(event.target.value) })} /></Field><Field><FieldLabel htmlFor="template-weight">權重</FieldLabel><Input id="template-weight" type="number" min="0" max="100" value={form.weight} onChange={(event) => setForm({ ...form, weight: Number(event.target.value) })} /></Field><Field><FieldLabel htmlFor="template-risk-threshold">預警分數</FieldLabel><Input id="template-risk-threshold" type="number" min="0" max={form.maxScore} value={form.riskThreshold} onChange={(event) => setForm({ ...form, riskThreshold: Number(event.target.value) })} /></Field></div>
        <Field><FieldLabel htmlFor="template-lesson-date">上課日期（套用時帶入評量）</FieldLabel><Input id="template-lesson-date" type="date" value={form.lessonDate} onChange={(event) => setForm({ ...form, lessonDate: event.target.value })} /></Field>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "處理中…" : "儲存範本"}</Button>
        {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
      </form>
    </div></>
  );
}
