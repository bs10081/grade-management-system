"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";

type Template = {
  id: string; name: string; description: string; assessmentTitle: string; category: string;
  maxScore: number; paperMaxScore?: number; weight: number; riskThreshold: number; lessonDate?: string; version: number;
};
type Course = { id: string; name: string; term: string };

const initialForm = {
  name: "", description: "", assessmentTitle: "", category: "assignment",
  maxScore: 100, paperMaxScore: 10, weight: 10, riskThreshold: 60, lessonDate: "",
};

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
  if (!templates) return <div className="lookup-loading">正在載入課程範本…</div>;

  return (
    <><div className="course-toolbar"><label>目前課程<select value={courseId} onChange={(event) => { setTemplates(null); setCourseId(event.target.value); }}>{courses.map((course) => <option key={course.id} value={course.id}>{course.term}｜{course.name}</option>)}</select></label></div><div className="template-layout">
      <section className="template-list">
        {templates.map((template) => (
          <article className="template-card" key={template.id}>
            <div className="template-icon">T</div>
            <div className="template-copy"><div><span className="category-pill">{template.category}</span><small>v{template.version}</small></div><h3>{template.name}</h3><p>{template.description}</p><dl><div><dt>預設標題</dt><dd>{template.assessmentTitle}</dd></div><div><dt>滿分</dt><dd>{template.maxScore}{template.paperMaxScore ? `（紙本 ${template.paperMaxScore} 分）` : ""}</dd></div><div><dt>權重</dt><dd>{template.weight}</dd></div><div><dt>預警線</dt><dd>{template.riskThreshold}</dd></div><div><dt>上課日期</dt><dd>{template.lessonDate ?? "未設定"}</dd></div></dl></div>
            <button className="button primary" disabled={busy} onClick={() => apply(template)}>套用範本</button>
          </article>
        ))}
      </section>

      <form className="panel template-form" onSubmit={create}>
        <div><p className="eyebrow">NEW TEMPLATE</p><h2>建立課程專屬範本</h2><p className="muted">將評量規則封裝成可重複套用的模組。</p></div>
        <label>範本名稱<input required minLength={2} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：每週 10 分作業" /></label>
        <label>說明<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="適用情境與登分方式" /></label>
        <label>預設評量標題<input required minLength={2} value={form.assessmentTitle} onChange={(event) => setForm({ ...form, assessmentTitle: event.target.value })} placeholder="例如：第 N 週作業" /></label>
        <div className="form-grid"><label>類別<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}><option value="assignment">assignment</option><option value="worksheet">worksheet</option><option value="quiz">quiz</option><option value="exam">exam</option></select></label><label>系統滿分<input type="number" min="1" value={form.maxScore} onChange={(event) => setForm({ ...form, maxScore: Number(event.target.value) })} /></label><label>紙本滿分<input type="number" min="1" max={form.maxScore} value={form.paperMaxScore} onChange={(event) => setForm({ ...form, paperMaxScore: Number(event.target.value) })} /></label><label>權重<input type="number" min="0" max="100" value={form.weight} onChange={(event) => setForm({ ...form, weight: Number(event.target.value) })} /></label><label>預警分數<input type="number" min="0" max={form.maxScore} value={form.riskThreshold} onChange={(event) => setForm({ ...form, riskThreshold: Number(event.target.value) })} /></label></div>
        <label>上課日期（套用時帶入評量）<input type="date" value={form.lessonDate} onChange={(event) => setForm({ ...form, lessonDate: event.target.value })} /></label>
        <button className="button primary full" disabled={busy}>{busy ? "處理中…" : "儲存範本"}</button>
        {message && <p className="notice neutral">{message}</p>}
      </form>
    </div></>
  );
}
