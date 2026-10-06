"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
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
  if (!reports) return <div className="dashboard-loading"><span /><span /><span /></div>;

  return <section className="panel risk-panel">
    <div className="panel-heading"><div><p className="eyebrow">DATA QUALITY</p><h2>學生差異回報</h2></div><span className="muted">{reports.filter((item) => item.status === "open").length} 件待處理</span></div>
    <div className="table-wrap"><table>
      <thead><tr><th>學生／評量</th><th>紙本</th><th>系統</th><th>狀態</th><th>說明／處理</th></tr></thead>
      <tbody>{reports.map((report) => <tr key={report.id}>
        <td><strong>{report.student.displayName}</strong><small>{report.student.studentId} · {report.assessment.title}</small></td>
        <td><strong className="overall-score">{report.physicalScore}</strong><small>／ {report.assessment.paperMaxScore ?? report.assessment.maxScore}</small></td>
        <td>{report.systemScore}<small>／ {report.assessment.maxScore} · grade v{report.gradeVersion}</small></td>
        <td><span className={`risk-pill ${report.status === "open" ? "watch" : "on_track"}`}>{report.status}</span></td>
        <td>{report.note || "未填說明"}{report.status === "open" ? <div className="button-row">
          <button className="button primary" onClick={() => resolve(report, "resolved")}>已更正／已核對</button>
          <button className="button ghost" onClick={() => resolve(report, "rejected")}>駁回</button>
        </div> : <small>{report.resolutionNote}</small>}</td>
      </tr>)}</tbody>
    </table></div>
  </section>;
}

