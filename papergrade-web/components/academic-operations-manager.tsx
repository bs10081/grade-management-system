"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";
import { useCurrentRole } from "@/lib/client-session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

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

const attendanceTypeItems = [
  { label: "請假（bypass）", value: "leave" },
  { label: "曠課", value: "absent" },
  { label: "遲到", value: "late" },
];
const scorePolicyItems = [
  { label: "replace｜完全取代", value: "replace" },
  { label: "max｜取較高", value: "max" },
  { label: "latest｜取最新", value: "latest" },
];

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
  if (!data) return <div className="grid grid-cols-3 gap-3.5"><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /><Skeleton className="h-[150px] rounded-xl" /></div>;

  return <div className="grid gap-4">
    <div className="flex items-end justify-between gap-4 rounded-xl border border-border bg-card/80 px-4 py-3">
      <Field className="gap-1">
        <FieldLabel className="text-[10px] font-bold text-muted-foreground">目前課程</FieldLabel>
        <Select aria-label="目前課程" items={courses.map((course) => ({ label: `${course.term}｜${course.name}`, value: course.id }))} value={courseId} onValueChange={(value) => setCourseId(value ?? "")}>
          <SelectTrigger size="sm" className="min-w-[220px]"><SelectValue /></SelectTrigger>
          <SelectPopup>
            {courses.map((course) => <SelectItem key={course.id} value={course.id}>{course.term}｜{course.name}</SelectItem>)}
          </SelectPopup>
        </Select>
      </Field>
      <Badge variant={data.course.isLocked ? "error" : "success"} size="sm">{data.course.isLocked ? "課程已鎖定" : "允許學務操作"}</Badge>
    </div>
    {message && <Alert variant="success"><AlertDescription>{message}</AlertDescription></Alert>}
    {error && <Alert variant="error"><AlertDescription>{error}</AlertDescription></Alert>}

    <section className="rounded-xl border border-border bg-card p-6">
      <div className="mb-5 flex items-end justify-between gap-6">
        <div><p className="eyebrow">PUBLICATION GATE</p><h2 className="m-0 font-heading text-[32px] font-medium leading-none tracking-[-.025em]">評量公布狀態</h2></div>
        <span className="text-muted-foreground">preview checksum 防止確認後資料漂移</span>
      </div>
      {publication && <form className="mb-[18px] grid grid-cols-2 gap-3.5 rounded-xl border border-primary/25 bg-accent/60 p-[18px] max-[1000px]:grid-cols-1" onSubmit={submitPublication}>
        <div><strong>{publication.publish ? "確認公布成績" : "確認撤回成績"}</strong><p className="my-1 font-heading text-lg">{publication.assessment.title} · {publication.assessment.preview.gradeCount}/{publication.assessment.preview.studentCount} 人已有成績列</p><small className="text-[11px] text-muted-foreground">publication v{publication.assessment.publicationVersion} · checksum {publication.assessment.preview.checksum.slice(0, 12)}…</small></div>
        <Field>
          <FieldLabel htmlFor="publication-reason">操作原因</FieldLabel>
          <Textarea id="publication-reason" value={publicationReason} onChange={(event) => setPublicationReason(event.target.value)} minLength={3} maxLength={240} required autoFocus />
        </Field>
        <div className="col-span-full flex flex-wrap justify-end gap-2.5 max-[1000px]:justify-start"><Button type="submit" variant={publication.publish ? "default" : "destructive"} disabled={busy}>{publication.publish ? "確認公布" : "確認撤回"}</Button><Button type="button" variant="ghost" onClick={() => setPublication(null)}>取消</Button></div>
      </form>}
      <Table>
        <TableHeader><TableRow><TableHead>評量</TableHead><TableHead>類型／來源</TableHead><TableHead>登分進度</TableHead><TableHead>公布</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
        <TableBody>
          {data.assessments.map((assessment) => <TableRow key={assessment.id}>
            <TableCell><strong>{assessment.title}</strong><small className="block text-muted-foreground">{assessment.lessonDate ? `課程日期 ${assessment.lessonDate}` : `滿分 ${assessment.maxScore}`}</small></TableCell>
            <TableCell>{assessment.makeupForAssessmentId ? <div className="flex flex-col items-start gap-1"><Badge variant="success" size="sm">補考</Badge><small className="text-muted-foreground">{assessment.primaryTitle} · {assessment.scorePolicy}</small></div> : assessment.category}</TableCell>
            <TableCell>{assessment.preview.gradeCount} / {assessment.preview.studentCount}<small className="block text-muted-foreground">preview v{assessment.publicationVersion}</small></TableCell>
            <TableCell><Badge variant={assessment.resultsState === "published" ? "success" : "warning"} size="sm">{assessment.resultsState === "published" ? "已公布" : "草稿"}</Badge>{assessment.resultsPublishedAt && <small className="block text-muted-foreground">{new Date(assessment.resultsPublishedAt).toLocaleString("zh-TW")}</small>}</TableCell>
            <TableCell>{isTeacher
              ? <Button size="sm" variant={assessment.resultsState === "published" ? "outline" : "default"} onClick={() => { setPublication({ assessment, publish: assessment.resultsState !== "published" }); setPublicationReason(""); }} disabled={busy || data.course.isLocked}>{assessment.resultsState === "published" ? "撤回" : "預覽並公布"}</Button>
              : <span className="text-muted-foreground">公布由老師執行</span>}</TableCell>
          </TableRow>)}
        </TableBody>
      </Table>
    </section>

    <div className="grid grid-cols-2 gap-4 max-[1000px]:grid-cols-1">
      <section className="rounded-xl border border-border bg-card p-6"><p className="eyebrow">ATTENDANCE</p><h2 className="m-0 mb-[18px] font-heading text-[26px] font-medium">記錄出席事件</h2><form className="grid gap-3" onSubmit={submitAttendance}>
        <Field>
          <FieldLabel>學生</FieldLabel>
          <Select aria-label="學生" items={data.students.map((student) => ({ label: `${student.studentId}｜${student.displayName}`, value: student.id }))} value={attendance.studentUserId} onValueChange={(value) => setAttendance({ ...attendance, studentUserId: value ?? "" })}>
            <SelectTrigger size="sm"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {data.students.map((student) => <SelectItem key={student.id} value={student.id}>{student.studentId}｜{student.displayName}</SelectItem>)}
            </SelectPopup>
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2.5"><Field><FieldLabel htmlFor="attendance-date">日期</FieldLabel><Input id="attendance-date" type="date" value={attendance.date} onChange={(event) => setAttendance({ ...attendance, date: event.target.value })} required /></Field><Field><FieldLabel>類型</FieldLabel><Select aria-label="類型" items={attendanceTypeItems} value={attendance.recordType} onValueChange={(value) => setAttendance({ ...attendance, recordType: value ?? "leave" })}><SelectTrigger size="sm"><SelectValue /></SelectTrigger><SelectPopup>{attendanceTypeItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></Field></div>
        <Field><FieldLabel htmlFor="attendance-note">備註</FieldLabel><Textarea id="attendance-note" value={attendance.note} onChange={(event) => setAttendance({ ...attendance, note: event.target.value })} maxLength={240} /></Field>
        <Button type="submit" disabled={busy || data.course.isLocked}>記錄出席</Button>
      </form></section>

      <section className="rounded-xl border border-border bg-card p-6"><p className="eyebrow">MAKEUP ASSESSMENT</p><h2 className="m-0 mb-[18px] font-heading text-[26px] font-medium">建立補考／重考</h2>{!isTeacher ? <Alert><AlertDescription>補考／重考由老師建立。</AlertDescription></Alert> : examPrimaries.length ? <form className="grid gap-3" onSubmit={submitMakeup}>
        <Field>
          <FieldLabel>主考</FieldLabel>
          <Select aria-label="主考" items={examPrimaries.map((item) => ({ label: item.title, value: item.id }))} value={makeup.primaryId} onValueChange={(value) => setMakeup({ ...makeup, primaryId: value ?? "" })}>
            <SelectTrigger size="sm"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {examPrimaries.map((item) => <SelectItem key={item.id} value={item.id}>{item.title}</SelectItem>)}
            </SelectPopup>
          </Select>
        </Field>
        <Field><FieldLabel htmlFor="makeup-title">名稱</FieldLabel><Input id="makeup-title" value={makeup.title} onChange={(event) => setMakeup({ ...makeup, title: event.target.value })} minLength={2} maxLength={120} required placeholder="例如：期中補考一" /></Field>
        <div className="grid grid-cols-2 gap-2.5"><Field><FieldLabel htmlFor="makeup-date">日期</FieldLabel><Input id="makeup-date" type="date" value={makeup.assessmentDate} onChange={(event) => setMakeup({ ...makeup, assessmentDate: event.target.value })} required /></Field><Field><FieldLabel>採計</FieldLabel><Select aria-label="採計" items={scorePolicyItems} value={makeup.scorePolicy} onValueChange={(value) => setMakeup({ ...makeup, scorePolicy: value ?? "replace" })}><SelectTrigger size="sm"><SelectValue /></SelectTrigger><SelectPopup>{scorePolicyItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></Field></div>
        <Button type="submit" disabled={busy || data.course.isLocked}>建立補考與紙本 QR</Button>
      </form> : <Alert><AlertDescription>目前沒有 midterm／final／workshop 主考；請先從評量範本建立主考。</AlertDescription></Alert>}</section>
    </div>
  </div>;
}
