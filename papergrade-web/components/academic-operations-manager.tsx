"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";
import { useCurrentRole } from "@/lib/client-session";

type Course = { id: string; name: string; term: string };
type AssessmentOperation = {
  id: string;
  title: string;
  category: string;
  maxScore: number;
  lessonDate: string | null;
  makeupForAssessmentId: string | null;
  primaryTitle: string | null;
  scorePolicy: "replace" | "max" | "latest" | null;
  assessmentDate: string | null;
  resultsState: "draft" | "published";
  resultsPublishedAt: string | null;
  publicationVersion: number;
  preview: { gradeCount: number; studentCount: number; checksum: string };
};
type Operations = {
  course: Course & { isLocked: boolean };
  assessments: AssessmentOperation[];
  students: { id: string; displayName: string; studentId?: string }[];
};

export function AcademicOperationsManager() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [data, setData] = useState<Operations | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [publication, setPublication] = useState<{ assessment: AssessmentOperation; publish: boolean } | null>(null);
  const [publicationReason, setPublicationReason] = useState("");
  const [attendance, setAttendance] = useState({ studentUserId: "", date: "", recordType: "leave", note: "" });
  const [makeup, setMakeup] = useState({ primaryId: "", title: "", assessmentDate: "", scorePolicy: "replace" });
  const role = useCurrentRole();
  const isTeacher = role === "teacher";

  useEffect(() => {
    void apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items); setCourseId(items[0]?.id ?? "");
    }).catch((reason) => setError((reason as Error).message));
  }, []);
  useEffect(() => { if (courseId) void load(courseId); }, [courseId]);

  async function load(selected = courseId) {
    setError("");
    try {
      const result = await apiFetch<Operations>(`/api/teacher/academic-operations?courseId=${encodeURIComponent(selected)}`);
      setData(result);
      setAttendance((current) => ({ ...current, studentUserId: current.studentUserId || result.students[0]?.id || "" }));
      const firstExam = result.assessments.find((item) => !item.makeupForAssessmentId && ["midterm", "final", "workshop"].includes(item.category));
      setMakeup((current) => ({ ...current, primaryId: current.primaryId || firstExam?.id || "" }));
    } catch (reason) { setError((reason as Error).message); }
  }

  const examPrimaries = useMemo(() => data?.assessments.filter((item) =>
    !item.makeupForAssessmentId && ["midterm", "final", "workshop"].includes(item.category)) ?? [], [data]);

  async function submitPublication(event: FormEvent) {
    event.preventDefault();
    if (!publication) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch(`/api/teacher/assessments/${publication.assessment.id}/publication`, {
        method: "POST", headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          publish: publication.publish,
          expectedVersion: publication.assessment.publicationVersion,
          previewChecksum: publication.assessment.preview.checksum,
          reason: publicationReason.trim(),
        }),
      });
      setMessage(publication.publish ? "成績已公布，學生現在可查看並比對紙本。" : "成績已撤回，學生端不再透露分數是否存在。");
      setPublication(null); setPublicationReason(""); await load();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  async function submitAttendance(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch("/api/teacher/attendance", {
        method: "POST", headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ courseId, ...attendance }),
      });
      setMessage(attendance.recordType === "leave" ? "請假已記錄；同日有 lesson date 的作業／學習單會在計算時回溯 bypass。" : "出席事件已記錄；absent／late 不會觸發請假 bypass。");
      setAttendance((current) => ({ ...current, note: "" }));
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  async function submitMakeup(event: FormEvent) {
    event.preventDefault();
    if (!makeup.primaryId) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch(`/api/teacher/assessments/${makeup.primaryId}/makeup`, {
        method: "POST", headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ title: makeup.title, assessmentDate: makeup.assessmentDate, scorePolicy: makeup.scorePolicy }),
      });
      setMessage("補考／重考評量與每位學生的獨立紙本 QR 已建立；成績預設為草稿。");
      setMakeup((current) => ({ ...current, title: "", assessmentDate: "" })); await load();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  if (error && !data) return <EmptyState title="無法載入學務操作" message={error} />;
  if (!data) return <div className="dashboard-loading"><span /><span /><span /></div>;

  return <div className="academic-ops">
    <div className="course-toolbar"><label>目前課程<select value={courseId} onChange={(event) => setCourseId(event.target.value)}>{courses.map((course) => <option key={course.id} value={course.id}>{course.term}｜{course.name}</option>)}</select></label><span className={`risk-pill ${data.course.isLocked ? "critical" : "on_track"}`}>{data.course.isLocked ? "課程已鎖定" : "允許學務操作"}</span></div>
    {message && <p className="notice success">{message}</p>}
    {error && <p className="notice danger">{error}</p>}

    <section className="panel publication-panel">
      <div className="panel-heading"><div><p className="eyebrow">PUBLICATION GATE</p><h2>評量公布狀態</h2></div><span className="muted">preview checksum 防止確認後資料漂移</span></div>
      {publication && <form className="review-confirm" onSubmit={submitPublication}>
        <div><strong>{publication.publish ? "確認公布成績" : "確認撤回成績"}</strong><p>{publication.assessment.title} · {publication.assessment.preview.gradeCount}/{publication.assessment.preview.studentCount} 人已有成績列</p><small>publication v{publication.assessment.publicationVersion} · checksum {publication.assessment.preview.checksum.slice(0, 12)}…</small></div>
        <label>操作原因<textarea value={publicationReason} onChange={(event) => setPublicationReason(event.target.value)} minLength={3} maxLength={240} required autoFocus /></label>
        <div className="button-row"><button className={`button ${publication.publish ? "primary" : "danger"}`} disabled={busy}>{publication.publish ? "確認公布" : "確認撤回"}</button><button type="button" className="button ghost" onClick={() => setPublication(null)}>取消</button></div>
      </form>}
      <div className="table-wrap"><table><thead><tr><th>評量</th><th>類型／來源</th><th>登分進度</th><th>公布</th><th>操作</th></tr></thead><tbody>
        {data.assessments.map((assessment) => <tr key={assessment.id}>
          <td><strong>{assessment.title}</strong><small>{assessment.lessonDate ? `課程日期 ${assessment.lessonDate}` : `滿分 ${assessment.maxScore}`}</small></td>
          <td>{assessment.makeupForAssessmentId ? <><span className="category-pill">補考</span><small>{assessment.primaryTitle} · {assessment.scorePolicy}</small></> : assessment.category}</td>
          <td>{assessment.preview.gradeCount} / {assessment.preview.studentCount}<small>preview v{assessment.publicationVersion}</small></td>
          <td><span className={`risk-pill ${assessment.resultsState === "published" ? "on_track" : "watch"}`}>{assessment.resultsState === "published" ? "已公布" : "草稿"}</span>{assessment.resultsPublishedAt && <small>{new Date(assessment.resultsPublishedAt).toLocaleString("zh-TW")}</small>}</td>
          <td>{isTeacher
            ? <button className={`button ${assessment.resultsState === "published" ? "secondary" : "primary"}`} onClick={() => { setPublication({ assessment, publish: assessment.resultsState !== "published" }); setPublicationReason(""); }} disabled={busy || data.course.isLocked}>{assessment.resultsState === "published" ? "撤回" : "預覽並公布"}</button>
            : <span className="muted">公布由老師執行</span>}</td>
        </tr>)}
      </tbody></table></div>
    </section>

    <div className="academic-forms">
      <section className="panel ops-form"><p className="eyebrow">ATTENDANCE</p><h2>記錄出席事件</h2><form onSubmit={submitAttendance}>
        <label>學生<select value={attendance.studentUserId} onChange={(event) => setAttendance({ ...attendance, studentUserId: event.target.value })}>{data.students.map((student) => <option key={student.id} value={student.id}>{student.studentId}｜{student.displayName}</option>)}</select></label>
        <div className="form-grid"><label>日期<input type="date" value={attendance.date} onChange={(event) => setAttendance({ ...attendance, date: event.target.value })} required /></label><label>類型<select value={attendance.recordType} onChange={(event) => setAttendance({ ...attendance, recordType: event.target.value })}><option value="leave">請假（bypass）</option><option value="absent">曠課</option><option value="late">遲到</option></select></label></div>
        <label>備註<textarea value={attendance.note} onChange={(event) => setAttendance({ ...attendance, note: event.target.value })} maxLength={240} /></label>
        <button className="button primary" disabled={busy || data.course.isLocked}>記錄出席</button>
      </form></section>

      <section className="panel ops-form"><p className="eyebrow">MAKEUP ASSESSMENT</p><h2>建立補考／重考</h2>{!isTeacher ? <p className="notice neutral">補考／重考由老師建立。</p> : examPrimaries.length ? <form onSubmit={submitMakeup}>
        <label>主考<select value={makeup.primaryId} onChange={(event) => setMakeup({ ...makeup, primaryId: event.target.value })}>{examPrimaries.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <label>名稱<input value={makeup.title} onChange={(event) => setMakeup({ ...makeup, title: event.target.value })} minLength={2} maxLength={120} required placeholder="例如：期中補考一" /></label>
        <div className="form-grid"><label>日期<input type="date" value={makeup.assessmentDate} onChange={(event) => setMakeup({ ...makeup, assessmentDate: event.target.value })} required /></label><label>採計<select value={makeup.scorePolicy} onChange={(event) => setMakeup({ ...makeup, scorePolicy: event.target.value })}><option value="replace">replace｜完全取代</option><option value="max">max｜取較高</option><option value="latest">latest｜取最新</option></select></label></div>
        <button className="button primary" disabled={busy || data.course.isLocked}>建立補考與紙本 QR</button>
      </form> : <p className="notice neutral">目前沒有 midterm／final／workshop 主考；請先從評量範本建立主考。</p>}</section>
    </div>
  </div>;
}
