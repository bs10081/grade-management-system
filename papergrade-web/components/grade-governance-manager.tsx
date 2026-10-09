"use client";

import { FormEvent, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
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
  if (!governance || !requests) return <div className="grid grid-cols-3 gap-3.5"><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /></div>;
  const pending = requests.filter((item) => item.status === "pending");
  const courseItems = courses.map((course) => ({ label: `${course.name} · ${course.term}`, value: course.id }));

  return <div className="grid grid-cols-[340px_minmax(0,1fr)] items-start gap-4 max-[1000px]:grid-cols-1">
    <section className="sticky top-[100px] rounded-xl border border-border bg-card p-6 max-[1000px]:static">
      <div className="mb-5 flex items-center justify-between gap-[30px]"><div><p className="eyebrow">WRITE POLICY</p><h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">課程寫入政策</h2></div><Badge variant={governance.isLocked ? "error" : "success"} size="sm">{governance.isLocked ? "課程已鎖定" : "允許寫入"}</Badge></div>
      <Field className="mt-[18px] gap-1.5">
        <FieldLabel className="text-[10px] font-bold text-muted-foreground">課程</FieldLabel>
        <Select aria-label="課程" disabled={busy} items={courseItems} value={courseId} onValueChange={(value) => setCourseId(value ?? "")}>
          <SelectTrigger size="sm" className="w-auto min-w-[220px]"><SelectValue /></SelectTrigger>
          <SelectPopup>{courseItems.map((course) => <SelectItem key={course.value} value={course.value}>{course.label}</SelectItem>)}</SelectPopup>
        </Select>
      </Field>
      <form onSubmit={savePolicy} className="mt-5 grid gap-4">
        <Field className="grid grid-cols-[auto_1fr] items-start gap-2.5 rounded-xl border border-border bg-accent p-3.5">
          <Checkbox id="grade-lock-on-save" className="mt-0.5" checked={draft.gradeLockOnSave} onCheckedChange={(checked) => setDraft({ ...draft, gradeLockOnSave: checked })} disabled={governance.isLocked} />
          <FieldLabel htmlFor="grade-lock-on-save" className="flex-col items-start gap-0.5"><strong>儲存後鎖定成績</strong><small className="font-normal text-muted-foreground">每次正式寫入後即鎖定；後續助教修改自動轉為待審。</small></FieldLabel>
        </Field>
        <Field className="gap-1.5">
          <FieldLabel htmlFor="threshold" className="text-[10px] font-bold text-muted-foreground">助教改分送審門檻</FieldLabel>
          <Input id="threshold" type="number" min="0" step="0.1" value={draft.threshold} onChange={(event) => setDraft({ ...draft, threshold: event.target.value })} placeholder="留空表示不設差額門檻" disabled={governance.isLocked} />
          <FieldDescription>新舊分數的絕對差大於此值時，只建立申請、不直接改分。</FieldDescription>
        </Field>
        <Field className="grid grid-cols-[auto_1fr] items-start gap-2.5 rounded-xl border border-destructive/32 bg-destructive/4 p-3.5">
          <Checkbox id="course-lock" className="mt-0.5" checked={draft.isLocked} onCheckedChange={(checked) => setDraft({ ...draft, isLocked: checked })} />
          <FieldLabel htmlFor="course-lock" className="flex-col items-start gap-0.5"><strong>鎖定整門課程</strong><small className="font-normal text-muted-foreground">鎖定期間登分、審核套用與個別解鎖全部回傳 423。</small></FieldLabel>
        </Field>
        <Field className="gap-1.5">
          <FieldLabel htmlFor="policy-reason" className="text-[10px] font-bold text-muted-foreground">政策變更原因</FieldLabel>
          <Textarea id="policy-reason" value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} minLength={3} maxLength={240} required placeholder="例如：期末成績結算前凍結寫入" />
        </Field>
        <Button type="submit" variant={draft.isLocked && !governance.isLocked ? "destructive" : "default"} loading={busy} disabled={busy}>{busy ? "處理中" : governance.isLocked ? "確認解鎖／更新" : "儲存政策"}</Button>
      </form>
      <footer className="mt-4 border-t border-border pt-3 text-[11px] text-muted-foreground">政策版本 v{governance.policyVersion}{governance.lockedAt ? ` · 鎖定於 ${new Date(governance.lockedAt).toLocaleString("zh-TW")}` : ""}</footer>
    </section>

    <section className="min-w-0 rounded-xl border border-border bg-card p-6">
      <div className="mb-5 flex items-center justify-between gap-[30px]"><div><p className="eyebrow">APPROVAL QUEUE</p><h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">改分審核佇列</h2></div><span className="text-muted-foreground">{pending.length} 件待審</span></div>
      {message && <Alert variant="success" className="mb-4"><AlertDescription>{message}</AlertDescription></Alert>}
      {error && <Alert variant="error" className="mb-4"><AlertDescription>{error}</AlertDescription></Alert>}
      {reviewDraft && <form onSubmit={submitReview} className={`mb-[18px] grid grid-cols-2 gap-3.5 rounded-xl border p-[18px] max-[680px]:grid-cols-1 ${reviewDraft.decision === "approved" ? "border-success/32 bg-success/4" : "border-destructive/32 bg-destructive/4"}`}>
        <div><strong>{reviewDraft.decision === "approved" ? "確認核准並套用改分" : "確認駁回改分申請"}</strong><p className="my-1 font-heading text-lg">{reviewDraft.item.student.displayName} · {reviewDraft.item.assessment.title}：{reviewDraft.item.oldScore ?? "缺交"} → {reviewDraft.item.newScore ?? "缺交"}</p><small className="text-[11px] text-muted-foreground">申請基準 grade v{reviewDraft.item.gradeVersion}；送出時仍會再次檢查目前版本。</small></div>
        <Field className="gap-1.5">
          <FieldLabel htmlFor="review-note" className="text-[10px] font-bold text-muted-foreground">審核說明</FieldLabel>
          <Textarea id="review-note" value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} minLength={3} maxLength={240} required autoFocus placeholder={reviewDraft.decision === "approved" ? "例如：已核對原始紙本與批改紀錄" : "例如：紙本分數與系統紀錄一致"} />
        </Field>
        <div className="col-span-full flex flex-wrap justify-end gap-2.5"><Button type="submit" variant={reviewDraft.decision === "approved" ? "default" : "destructive"} loading={busy}>{reviewDraft.decision === "approved" ? "確認核准並套用" : "確認駁回"}</Button><Button variant="ghost" type="button" onClick={() => { setReviewDraft(null); setReviewNote(""); }} disabled={busy}>取消</Button></div>
      </form>}
      {requests.length === 0 ? <EmptyState title="目前沒有改分申請" message="超過門檻或嘗試修改已鎖定成績時，申請會出現在這裡。" /> : <Table>
        <TableHeader><TableRow><TableHead>學生／評量</TableHead><TableHead>變更</TableHead><TableHead>申請依據</TableHead><TableHead>狀態</TableHead><TableHead>處理</TableHead></TableRow></TableHeader>
        <TableBody>{requests.map((item) => <TableRow key={item.id}>
          <TableCell className="whitespace-normal"><strong>{item.student.displayName}</strong><small className="block text-muted-foreground">{item.student.studentId} · {item.assessment.title}</small><small className="block text-muted-foreground">目前 grade v{item.currentGrade?.version ?? "?"}{item.currentGrade?.locked ? " · 已鎖定" : ""}</small></TableCell>
          <TableCell><strong className="font-heading text-[19px] whitespace-nowrap">{item.oldScore ?? "缺交"} → {item.newScore ?? "缺交"}</strong><small className="block text-muted-foreground">申請基準 v{item.gradeVersion}</small></TableCell>
          <TableCell className="whitespace-normal leading-normal">{item.reason}<small className="block text-muted-foreground">{item.requester.displayName} · {item.requestType === "threshold_exceeded" ? "超過差額門檻" : "修改鎖定成績"}</small></TableCell>
          <TableCell className="whitespace-normal"><Badge variant={item.status === "pending" ? "warning" : item.status === "approved" ? "success" : "error"} size="sm">{item.status}</Badge>{item.reviewNote && <small className="block text-muted-foreground">{item.reviewNote}</small>}</TableCell>
          <TableCell>{item.status === "pending" ? <div className="flex flex-wrap gap-2.5">
            <Button size="xs" onClick={() => { setReviewDraft({ item, decision: "approved" }); setReviewNote(""); }} disabled={busy || governance.isLocked}>核准</Button>
            <Button size="xs" variant="outline" onClick={() => { setReviewDraft({ item, decision: "rejected" }); setReviewNote(""); }} disabled={busy || governance.isLocked}>駁回</Button>
            {item.currentGrade?.locked && <Button size="xs" variant="ghost" onClick={() => unlock(item)} disabled={busy || governance.isLocked}>解鎖並使舊申請失效</Button>}
          </div> : <small className="text-muted-foreground">已完成審核</small>}</TableCell>
        </TableRow>)}</TableBody>
      </Table>}
    </section>
  </div>;
}
