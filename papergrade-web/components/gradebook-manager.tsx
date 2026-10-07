"use client";

import { FormEvent, useEffect, useState } from "react";
import { apiFetch, type ApiFailure } from "@/lib/client-api";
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
  if (!configuration) return <div className="dashboard-loading"><span /><span /><span /></div>;

  return <div className="gradebook-layout">
    <section className="panel gradebook-weights">
      <div className="panel-heading"><div><p className="eyebrow">CATEGORY FORMULA</p><h2>分類權重</h2></div><span className={`risk-pill ${configuration.course.isLocked ? "critical" : "on_track"}`}>{configuration.course.isLocked ? "課程已鎖定" : isTeacher ? "可變更" : "僅供檢視"}</span></div>
      <label className="course-select">課程<select value={courseId} onChange={(event) => setCourseId(event.target.value)} disabled={busy}>{courses.map((course) => <option key={course.id} value={course.id}>{course.name} · {course.term}</option>)}</select></label>
      <form onSubmit={save}>
        <div className="weight-grid">{configuration.weights.map((item) => <label key={item.category}><span>{item.label}<small>v{item.version}</small></span><input type="number" min="0" max="100" step="0.1" value={draft[item.category] ?? "0"} onChange={(event) => setDraft({ ...draft, [item.category]: event.target.value })} disabled={busy || configuration.course.isLocked || !isTeacher} /></label>)}</div>
        <div className="weight-total"><span>設定權重合計</span><strong>{configuration.configuredWeightTotal}</strong><small>{configuration.normalizationRule}</small></div>
        {isTeacher && <>
          <label>變更原因<textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={240} required placeholder="例如：依本學期課程大綱調整分類占比" disabled={busy || configuration.course.isLocked} /></label>
          <button className="button primary" disabled={busy || configuration.course.isLocked}>{busy ? "處理中" : "儲存全部權重"}</button>
        </>}
        {!isTeacher && <p className="notice neutral">分類權重由老師設定；助教可檢視並使用同一套公式匯出。</p>}
      </form>
    </section>

    <section className="panel gradebook-export">
      <div className="panel-heading"><div><p className="eyebrow">AUDITABLE EXPORT</p><h2>教師成績匯出</h2></div></div>
      <p>匯出內容包含六個分類分數、目前總成績、實際採計權重分母、缺漏、請假免計與原始考試低分旗標。</p>
      <ul><li>UTF-8 BOM CSV，可直接以 Excel 開啟</li><li>避免試算表公式注入</li><li>每次匯出保存 SHA-256、權重版本與成績版本快照</li></ul>
      <button type="button" className="button secondary" onClick={downloadExport} disabled={busy}>建立並下載 CSV</button>
      {lastExport && <div className="export-proof"><span>Export ID</span><code>{lastExport.id}</code><span>SHA-256</span><code>{lastExport.checksum}</code></div>}
      {message && <p className="notice success">{message}</p>}
      {error && <p className="notice danger">{error}</p>}
    </section>
  </div>;
}
