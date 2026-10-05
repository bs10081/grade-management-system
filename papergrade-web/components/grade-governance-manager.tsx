"use client";

import { FormEvent, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";

type Course = { id: string; name: string; term: string };
type Governance = {
  course: Course;
  gradeLockOnSave: boolean;
  gradeChangeApprovalThreshold: number | null;
  isLocked: boolean;
  lockedAt: string | null;
  lockedBy: string | null;
  policyVersion: number;
  pendingRequestCount: number;
};
type ChangeRequest = {
  id: string;
  gradeId: string;
  oldScore: number | null;
  newScore: number | null;
  reason: string;
  requestType: "threshold_exceeded" | "locked_grade_edit";
  status: "pending" | "approved" | "rejected" | "cancelled" | "superseded";
  gradeVersion: number;
  createdAt: string;
  reviewNote?: string;
  student: { displayName?: string; studentId?: string };
  assessment: { title?: string; maxScore?: number };
  requester: { displayName?: string };
  currentGrade: { id: string; score: number | null; version: number; locked: boolean } | null;
};
type Draft = {
  gradeLockOnSave: boolean;
  threshold: string;
  isLocked: boolean;
  reason: string;
};

export function GradeGovernanceManager() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [governance, setGovernance] = useState<Governance | null>(null);
  const [requests, setRequests] = useState<ChangeRequest[] | null>(null);
  const [draft, setDraft] = useState<Draft>({ gradeLockOnSave: false, threshold: "", isLocked: false, reason: "" });
  const [reviewDraft, setReviewDraft] = useState<{ item: ChangeRequest; decision: "approved" | "rejected" } | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items);
      setCourseId((current) => current || items[0]?.id || "");
    }).catch((reason) => setError((reason as Error).message));
  }, []);

  useEffect(() => {
    if (!courseId) return;
    void loadCourse(courseId);
  }, [courseId]);

  async function loadCourse(selectedCourseId = courseId) {
    setError("");
    try {
      const [policy, changeRequests] = await Promise.all([
        apiFetch<Governance>(`/api/teacher/governance?courseId=${encodeURIComponent(selectedCourseId)}`),
        apiFetch<ChangeRequest[]>(`/api/teacher/grade-change-requests?courseId=${encodeURIComponent(selectedCourseId)}`),
      ]);
      setGovernance(policy);
      setRequests(changeRequests);
      setDraft({
        gradeLockOnSave: policy.gradeLockOnSave,
        threshold: policy.gradeChangeApprovalThreshold == null ? "" : String(policy.gradeChangeApprovalThreshold),
        isLocked: policy.isLocked,
        reason: "",
      });
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  async function savePolicy(event: FormEvent) {
    event.preventDefault();
    if (!governance) return;
    if (draft.isLocked !== governance.isLocked) {
      const copy = draft.isLocked
        ? "鎖定後，所有登分、改分審核與成績解鎖都會暫停。確定鎖定課程？"
        : "解鎖後，符合權限與政策的成績寫入會恢復。確定解鎖課程？";
      if (!window.confirm(copy)) return;
    }
    const threshold = draft.threshold.trim() === "" ? null : Number(draft.threshold);
    if (threshold != null && (!Number.isFinite(threshold) || threshold < 0)) {
      setError("改分門檻必須是大於等於 0 的數值或留空。");
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const updated = await apiFetch<Governance>("/api/teacher/governance", {
        method: "PATCH",
        body: JSON.stringify({
          courseId,
          expectedVersion: governance.policyVersion,
          gradeLockOnSave: draft.gradeLockOnSave,
          gradeChangeApprovalThreshold: threshold,
          isLocked: draft.isLocked,
          reason: draft.reason,
        }),
      });
      setGovernance(updated);
      setDraft((current) => ({ ...current, reason: "" }));
      setMessage(updated.isLocked ? "課程已鎖定，成績寫入目前暫停。" : "成績治理政策已更新。");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitReview(event: FormEvent) {
    event.preventDefault();
    if (!reviewDraft || reviewNote.trim().length < 3) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch(`/api/teacher/grade-change-requests/${reviewDraft.item.id}`, {
        method: "PATCH",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ decision: reviewDraft.decision, reviewNote: reviewNote.trim() }),
      });
      setMessage(reviewDraft.decision === "approved" ? "改分已核准並套用。" : "改分申請已駁回，原成績未變更。");
      setReviewDraft(null); setReviewNote("");
      await loadCourse();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function unlock(item: ChangeRequest) {
    if (!item.currentGrade?.locked) return;
    if (!window.confirm("解鎖會增加成績版本，並使依據舊版本提出的待審申請失效。確定繼續？")) return;
    const reason = window.prompt("請輸入解鎖原因");
    if (!reason || reason.trim().length < 3) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch(`/api/teacher/grades/${item.currentGrade.id}/unlock`, {
        method: "POST",
        body: JSON.stringify({ expectedVersion: item.currentGrade.version, reason: reason.trim() }),
      });
      setMessage("成績已解鎖並建立新版號；舊版改分申請在核准時會自動標記失效。");
      await loadCourse();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error && courses.length === 0) return <EmptyState title="無法載入成績治理" message={error} />;
  if (!governance || !requests) return <div className="dashboard-loading"><span /><span /><span /></div>;
  const pending = requests.filter((item) => item.status === "pending");

  return <div className="governance-layout">
    <section className="panel governance-policy">
      <div className="panel-heading"><div><p className="eyebrow">WRITE POLICY</p><h2>課程寫入政策</h2></div><span className={`risk-pill ${governance.isLocked ? "critical" : "on_track"}`}>{governance.isLocked ? "課程已鎖定" : "允許寫入"}</span></div>
      <label className="course-select">課程<select value={courseId} onChange={(event) => setCourseId(event.target.value)} disabled={busy}>{courses.map((course) => <option key={course.id} value={course.id}>{course.name} · {course.term}</option>)}</select></label>
      <form onSubmit={savePolicy}>
        <label className="governance-check"><input type="checkbox" checked={draft.gradeLockOnSave} onChange={(event) => setDraft({ ...draft, gradeLockOnSave: event.target.checked })} disabled={governance.isLocked} /><span><strong>儲存後鎖定成績</strong><small>每次正式寫入後即鎖定；後續助教修改自動轉為待審。</small></span></label>
        <label>助教改分送審門檻<input type="number" min="0" step="0.1" value={draft.threshold} onChange={(event) => setDraft({ ...draft, threshold: event.target.value })} placeholder="留空表示不設差額門檻" disabled={governance.isLocked} /><small>新舊分數的絕對差大於此值時，只建立申請、不直接改分。</small></label>
        <label className="governance-check danger-check"><input type="checkbox" checked={draft.isLocked} onChange={(event) => setDraft({ ...draft, isLocked: event.target.checked })} /><span><strong>鎖定整門課程</strong><small>鎖定期間登分、審核套用與個別解鎖全部回傳 423。</small></span></label>
        <label>政策變更原因<textarea value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} minLength={3} maxLength={240} required placeholder="例如：期末成績結算前凍結寫入" /></label>
        <button className={`button ${draft.isLocked && !governance.isLocked ? "danger" : "primary"}`} disabled={busy}>{busy ? "處理中" : governance.isLocked ? "確認解鎖／更新" : "儲存政策"}</button>
      </form>
      <footer>政策版本 v{governance.policyVersion}{governance.lockedAt ? ` · 鎖定於 ${new Date(governance.lockedAt).toLocaleString("zh-TW")}` : ""}</footer>
    </section>

    <section className="panel governance-requests">
      <div className="panel-heading"><div><p className="eyebrow">APPROVAL QUEUE</p><h2>改分審核佇列</h2></div><span className="muted">{pending.length} 件待審</span></div>
      {message && <p className="notice success">{message}</p>}
      {error && <p className="notice danger">{error}</p>}
      {reviewDraft && <form className={`review-confirm ${reviewDraft.decision === "approved" ? "approve" : "reject"}`} onSubmit={submitReview}>
        <div><strong>{reviewDraft.decision === "approved" ? "確認核准並套用改分" : "確認駁回改分申請"}</strong><p>{reviewDraft.item.student.displayName} · {reviewDraft.item.assessment.title}：{reviewDraft.item.oldScore ?? "缺交"} → {reviewDraft.item.newScore ?? "缺交"}</p><small>申請基準 grade v{reviewDraft.item.gradeVersion}；送出時仍會再次檢查目前版本。</small></div>
        <label>審核說明<textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} minLength={3} maxLength={240} required autoFocus placeholder={reviewDraft.decision === "approved" ? "例如：已核對原始紙本與批改紀錄" : "例如：紙本分數與系統紀錄一致"} /></label>
        <div className="button-row"><button className={`button ${reviewDraft.decision === "approved" ? "primary" : "danger"}`} disabled={busy}>{reviewDraft.decision === "approved" ? "確認核准並套用" : "確認駁回"}</button><button type="button" className="button ghost" onClick={() => { setReviewDraft(null); setReviewNote(""); }} disabled={busy}>取消</button></div>
      </form>}
      {requests.length === 0 ? <div className="governance-empty"><strong>目前沒有改分申請</strong><p>超過門檻或嘗試修改已鎖定成績時，申請會出現在這裡。</p></div> : <div className="table-wrap"><table>
        <thead><tr><th>學生／評量</th><th>變更</th><th>申請依據</th><th>狀態</th><th>處理</th></tr></thead>
        <tbody>{requests.map((item) => <tr key={item.id}>
          <td><strong>{item.student.displayName}</strong><small>{item.student.studentId} · {item.assessment.title}</small><small>目前 grade v{item.currentGrade?.version ?? "?"}{item.currentGrade?.locked ? " · 已鎖定" : ""}</small></td>
          <td><strong className="grade-change-delta">{item.oldScore ?? "缺交"} → {item.newScore ?? "缺交"}</strong><small>申請基準 v{item.gradeVersion}</small></td>
          <td>{item.reason}<small>{item.requester.displayName} · {item.requestType === "threshold_exceeded" ? "超過差額門檻" : "修改鎖定成績"}</small></td>
          <td><span className={`risk-pill ${item.status === "pending" ? "watch" : item.status === "approved" ? "on_track" : "critical"}`}>{item.status}</span>{item.reviewNote && <small>{item.reviewNote}</small>}</td>
          <td>{item.status === "pending" ? <div className="button-row">
            <button className="button primary" onClick={() => { setReviewDraft({ item, decision: "approved" }); setReviewNote(""); }} disabled={busy || governance.isLocked}>核准</button>
            <button className="button secondary" onClick={() => { setReviewDraft({ item, decision: "rejected" }); setReviewNote(""); }} disabled={busy || governance.isLocked}>駁回</button>
            {item.currentGrade?.locked && <button className="button ghost" onClick={() => unlock(item)} disabled={busy || governance.isLocked}>解鎖並使舊申請失效</button>}
          </div> : <small>已完成審核</small>}</td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  </div>;
}
