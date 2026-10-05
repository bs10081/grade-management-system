"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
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
  if (!data) return <div className="dashboard-loading"><span /><span /><span /></div>;
  const rows = filter === "all" ? data.students : data.students.filter((student) => student.risk === filter);

  return (
    <div className="dashboard-stack">
      <div className="course-toolbar"><label>目前課程<select value={courseId} onChange={(event) => setCourseId(event.target.value)}>{courses.map((course) => <option key={course.id} value={course.id}>{course.term}｜{course.name}</option>)}</select></label><span>{data.course.term} · {data.course.name}</span></div>
      <section className="metric-grid">
        <button className={filter === "all" ? "selected" : ""} onClick={() => setFilter("all")}><span>修課人數</span><strong>{data.summary.students}</strong><small>{data.assessmentCount} 個評量</small></button>
        <button className={`critical ${filter === "critical" ? "selected" : ""}`} onClick={() => setFilter("critical")}><span>高風險預警</span><strong>{data.summary.critical}</strong><small>低於 60% 或缺 2 筆</small></button>
        <button className={`watch ${filter === "watch" ? "selected" : ""}`} onClick={() => setFilter("watch")}><span>需要關注</span><strong>{data.summary.watch}</strong><small>低於 70% 或缺 1 筆</small></button>
        <button className={`track ${filter === "on_track" ? "selected" : ""}`} onClick={() => setFilter("on_track")}><span>進度穩定</span><strong>{data.summary.onTrack}</strong><small>目前無明顯風險</small></button>
      </section>

      <section className="panel integrity-queue">
        <div><p className="eyebrow">DATA INTEGRITY</p><h2>資料品質待辦</h2><small>不改變學生學習風險分級；請依原始紙本、版本與 audit 個別核對。</small></div>
        <Link href="/teacher/discrepancies"><strong>{data.summary.openDiscrepancies}</strong><span>學生差異回報</span></Link>
        <Link href="/teacher/governance"><strong>{data.summary.pendingGradeChanges}</strong><span>待核准改分</span></Link>
      </section>

      <section className="panel risk-panel">
        <div className="panel-heading"><div><p className="eyebrow">EARLY WARNING</p><h2>學生風險清單</h2></div><span className="muted">依加權成績與缺漏即時計算</span></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>學生</th><th>目前成績</th><th>缺漏</th><th>系統判定</th><th>預警原因</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.student.id}>
                  <td><strong>{row.student.displayName}</strong><small>{row.student.studentId}</small></td>
                  <td><strong className="overall-score">{row.overall ?? "—"}{row.overall != null && "%"}</strong></td>
                  <td>{row.missingCount ? <span className="missing-count">{row.missingCount} 筆</span> : "—"}</td>
                  <td><span className={`risk-pill ${row.risk}`}>{riskLabel[row.risk]}</span></td>
                  <td>{row.reasons.length ? row.reasons.join("；") : "目前無預警"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
