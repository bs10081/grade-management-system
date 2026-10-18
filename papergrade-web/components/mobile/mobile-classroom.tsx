"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScanEngine, scanBeep } from "../scan-engine";
import { loadMobileSettings, saveMobileSettings } from "../mobile-settings";
import { apiFetch } from "@/lib/client-api";
import { extractScannedToken } from "@/lib/scan-token";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "@/components/ui/sheet";

type Course = { id: string; name: string; term: string };
type Assessment = { id: string; title: string; category: string; maxScore: number; paperMaxScore: number };
type Student = { id: string; displayName: string; studentId: string | null };

type BonusResult = {
  bonus: {
    id: string; date: string; target: string; pointsPaper: number; pointsSystem: number;
    assessmentId?: string; paperMaxScore?: number; systemMaxScore?: number;
    status: string; version: number;
  };
  idempotentReplay: boolean;
};

type ScanResult = {
  record: { id: string; date: string; recordType: string; status?: string };
  idempotentReplay: boolean;
  student: { displayName: string; studentId?: string };
};

type RosterRow = {
  student: Student;
  status: string | null;
  record: { id: string; recordType: string } | null;
  conflicts: { id: string; recordType: string }[];
};

type ApiFailure = Error & { code?: string; details?: Record<string, unknown> };
type Tone = "ok" | "warn" | "bad";

const TARGETS = [
  { value: "semester", label: "學期總分" },
  { value: "assessment", label: "指定評量" },
  { value: "interaction", label: "課堂互動" },
];

function todayIso(): string {
  // 以 Asia/Taipei 的「今天」為預設，避免凌晨時區偏移選錯日期。
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return parts;
}

/**
 * 手機「課堂操作」：加分＋掃描出缺勤，同一頁、同一課程上下文。
 *
 * 兩個模式（加分 / 出缺勤）共用課程＋日期，切換清楚標示，不會把缺席模式
 * 帶到正常分數輸入（作業掃描登分流程在 /m/scan，完全獨立、不受本頁影響）。
 *
 * 出缺勤：QR 只辨認學生；日期＋模式（缺席／遲到）由操作者先選，畫面上持續
 * 顯眼顯示。同場同狀態重掃不重複（不重複音效／計數）；不同狀態走明確更正
 * （填原因）。沒掃到的人不自動判定。
 */
export function MobileClassroom() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState("");
  const [mode, setMode] = useState<"bonus" | "attendance">("bonus");
  const [beep, setBeep] = useState(true);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<Tone>("ok");
  const [busy, setBusy] = useState(false);

  // 加分表單
  const [students, setStudents] = useState<Student[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [search, setSearch] = useState("");
  const [studentId, setStudentId] = useState("");
  const [bonusDate, setBonusDate] = useState(todayIso);
  const [target, setTarget] = useState("semester");
  const [assessmentId, setAssessmentId] = useState("");
  const [points, setPoints] = useState("");
  const [bonusReason, setBonusReason] = useState("");

  // 出缺勤
  const [attDate, setAttDate] = useState(todayIso);
  const [attMode, setAttMode] = useState<"absent" | "late">("absent");
  const [roster, setRoster] = useState<{ marked: number; unjudged: number; conflicts: number; students: RosterRow[] } | null>(null);
  const [correction, setCorrection] = useState<{ token: string; current: string; reason: string } | null>(null);
  const lastScanRef = useRef({ value: "", at: 0 });

  useEffect(() => {
    apiFetch<Course[]>("/api/courses").then((items) => {
      setCourses(items);
      if (items.length) setCourseId(items[0].id);
    }).catch((reason: Error) => notify("bad", `✗ 課程載入失敗：${reason.message}`));
  }, []);

  useEffect(() => { setBeep(loadMobileSettings().beep); }, []);

  useEffect(() => {
    if (!courseId) return;
    setStudents([]); setAssessments([]); setStudentId(""); setAssessmentId("");
    apiFetch<{ students: { student: { id: string; displayName: string; studentId: string | null } }[] }>(
      `/api/teacher/attendance?courseId=${encodeURIComponent(courseId)}&date=${attDate}`,
    ).then((data) => setStudents(data.students.map((row) => ({ ...row.student })))).catch(() => undefined);
    apiFetch<{ assessments: Assessment[] }>(`/api/staff/grading-list?courseId=${encodeURIComponent(courseId)}`)
      .then((data) => setAssessments(data.assessments.map((a) => ({
        id: a.id, title: a.title, category: a.category, maxScore: a.maxScore,
        paperMaxScore: a.paperMaxScore ?? a.maxScore,
      })))).catch(() => undefined);
  }, [courseId, attDate]);

  // 出缺勤模式：進入／換日期就拉該日名單，讓「掃了誰」一目了然。
  useEffect(() => {
    if (mode !== "attendance" || !courseId) return;
    apiFetch<{ marked: number; unjudged: number; conflicts: number; students: RosterRow[] }>(
      `/api/teacher/attendance?courseId=${encodeURIComponent(courseId)}&date=${attDate}`,
    ).then(setRoster).catch(() => undefined);
  }, [mode, courseId, attDate]);

  const notify = useCallback((nextTone: Tone, text: string, sound: "ok" | "dup" | "save" | "bad" = nextTone === "ok" ? "ok" : "bad") => {
    setTone(nextTone);
    setMessage(text);
    if (beep) scanBeep(sound);
  }, [beep]);

  useEffect(() => {
    if (tone === "ok" && message) {
      const timer = setTimeout(() => setMessage(""), 2500);
      return () => clearTimeout(timer);
    }
  }, [tone, message]);

  const selectedStudent = useMemo(() => students.find((s) => s.id === studentId) ?? null, [students, studentId]);
  const filteredStudents = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return students;
    return students.filter((s) => s.displayName.toLowerCase().includes(needle) || (s.studentId ?? "").toLowerCase().includes(needle));
  }, [students, search]);

  const selectedAssessment = useMemo(() => assessments.find((a) => a.id === assessmentId) ?? null, [assessments, assessmentId]);

  // 加分換算預覽：指定評量以紙本尺度輸入，顯示系統尺度影響。
  const bonusPreview = useMemo(() => {
    const value = Number(points);
    if (!Number.isFinite(value) || value <= 0) return null;
    if (target === "assessment") {
      if (!selectedAssessment) return "請先選擇要加分的評量。";
      const { paperMaxScore, maxScore } = selectedAssessment;
      const system = Math.round((value / 1) * (maxScore / paperMaxScore) * 100) / 100;
      return `紙本 +${value} → 該評量系統尺度 +${system}（紙本 ${paperMaxScore}／系統 ${maxScore}）`;
    }
    if (target === "semester") return `學期總分 +${value}（加權算完後直接加）`;
    return `課堂互動 +${value}（累加後按互動權重採計）`;
  }, [points, target, selectedAssessment]);

  async function submitBonus() {
    if (!courseId || !selectedStudent) { notify("bad", "✗ 請先選擇學生。"); return; }
    const value = Number(points);
    if (!Number.isFinite(value) || value <= 0) { notify("bad", "✗ 加分必須是正數（可含一位小數，例 +0.5）。"); return; }
    if (bonusReason.trim().length < 3) { notify("warn", "⚠ 加分原因至少 3 個字。"); return; }
    setBusy(true);
    try {
      const result = await apiFetch<BonusResult>("/api/teacher/bonuses", {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          courseId, studentUserId: selectedStudent.id, date: bonusDate, target,
          ...(target === "assessment" ? { assessmentId } : {}),
          points: value,
          reason: bonusReason.trim(),
        }),
      });
      notify("ok", `✓ ${selectedStudent.displayName}：${targetLabel(target)} +${result.bonus.pointsPaper}${result.idempotentReplay ? "（重複送出，未重複入帳）" : ""}`, "save");
      setPoints("");
      setBonusReason("");
    } catch (reason) {
      const failure = reason as ApiFailure;
      notify("bad", `✗ ${failure.message}`);
    } finally {
      setBusy(false);
    }
  }

  const recordScan = useCallback(async (raw: string, options: { confirmCorrection?: boolean; reason?: string } = {}) => {
    const token = extractScannedToken(raw);
    if (!token) return;
    setBusy(true);
    try {
      const result = await apiFetch<ScanResult>("/api/teacher/attendance/scan", {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          courseId, token, date: attDate, mode: attMode,
          ...(options.confirmCorrection ? { confirmCorrection: true, reason: options.reason ?? "" } : {}),
        }),
      });
      const label = attMode === "absent" ? "缺席" : "遲到";
      notify("ok", `✓ ${result.student.displayName}：${label}${result.idempotentReplay ? "（已登記過，未重複）" : ""}`, result.idempotentReplay ? "dup" : "save");
      // 刷新該日名單計數
      apiFetch<{ marked: number; unjudged: number; conflicts: number; students: RosterRow[] }>(
        `/api/teacher/attendance?courseId=${encodeURIComponent(courseId)}&date=${attDate}`,
      ).then(setRoster).catch(() => undefined);
    } catch (reason) {
      const failure = reason as ApiFailure;
      if (failure.code === "VERSION_CONFLICT" && failure.details?.current_record_type) {
        const current = String(failure.details.current_record_type);
        setCorrection({ token, current, reason: "" });
        notify("warn", `⚠ ${extractScannedToken(raw)}：已有「${typeLabel(current)}」，要改成「${typeLabel(attMode)}」請確認並填原因。`);
      } else if (failure.code === "TOKEN_NOT_FOUND") {
        notify("bad", "✗ 找不到這張紙本（不屬於本課程、已作廢或短碼無效）。");
      } else if (failure.code === "TOKEN_REVOKED") {
        notify("bad", "✗ 此紙本已作廢。");
      } else {
        notify("bad", `✗ ${failure.message}`);
      }
    } finally {
      setBusy(false);
    }
  }, [courseId, attDate, attMode, notify]);

  const accept = useCallback((raw: string) => {
    const trimmed = raw.trim();
    const now = Date.now();
    if (lastScanRef.current.value === trimmed && now - lastScanRef.current.at < 1500) return false;
    lastScanRef.current = { value: trimmed, at: now };
    if (!extractScannedToken(trimmed)) {
      notify("bad", "⚠ 這不是 PaperGrade 學習單 QR。");
      return false;
    }
    return true;
  }, [notify]);

  async function confirmCorrection() {
    if (!correction) return;
    if (correction.reason.trim().length < 3) { notify("warn", "⚠ 更正原因至少 3 個字。"); return; }
    const token = correction.token;
    setCorrection(null);
    await recordScan(token, { confirmCorrection: true, reason: correction.reason });
  }

  async function revokeRecord(recordId: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/teacher/attendance/${recordId}`, {
        method: "POST",
        headers: { "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ reason: "撤銷出缺勤（手機操作）" }),
      });
      notify("ok", "✓ 已撤銷，該日回到未判定。", "save");
      apiFetch<{ marked: number; unjudged: number; conflicts: number; students: RosterRow[] }>(
        `/api/teacher/attendance?courseId=${encodeURIComponent(courseId)}&date=${attDate}`,
      ).then(setRoster).catch(() => undefined);
    } catch (reason) {
      notify("bad", `✗ ${(reason as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  const courseName = courses.find((c) => c.id === courseId)?.name ?? "載入中";

  return (
    <>
      <div className="ui-statusline">
        <span className={`ui-dot ${mode === "attendance" ? "warn" : ""}`} />
        <span>{courseName}</span>
        <span className="sep">｜</span>
        <span>{mode === "bonus" ? "課堂加分" : `出缺勤・${attMode === "absent" ? "缺席" : "遲到"}模式`}</span>
        <span className="grow">{mode === "attendance" && roster ? <span>已登記 {roster.marked}・未判定 {roster.unjudged}</span> : null}</span>
      </div>

      <div className="ui-app-body scroll">
        <div className="grid gap-2.5">
          <Field className="gap-1">
            <FieldLabel className="text-[10px] font-bold text-muted-foreground">課程</FieldLabel>
            <Select aria-label="課程" items={courses.map((c) => ({ label: `${c.term}｜${c.name}`, value: c.id }))} value={courseId} onValueChange={(value) => setCourseId(value ?? "")}>
              <SelectTrigger><SelectValue placeholder="選擇課程" /></SelectTrigger>
              <SelectPopup>{courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.term}｜{c.name}</SelectItem>)}</SelectPopup>
            </Select>
          </Field>

          <div className="ui-chips">
            <Button type="button" size="sm" variant="outline" aria-pressed={mode === "bonus"} onClick={() => setMode("bonus")} className="rounded-full aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background">加分</Button>
            <Button type="button" size="sm" variant="outline" aria-pressed={mode === "attendance"} onClick={() => setMode("attendance")} className="rounded-full aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background">出缺勤</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { const next = !beep; setBeep(next); saveMobileSettings({ ...loadMobileSettings(), beep: next }); }}>音效：{beep ? "開" : "關"}</Button>
          </div>
        </div>

        {message ? (
          tone === "ok" ? <div className="ui-confirm" role="status"><span>{message}</span></div>
            : <Alert variant={tone === "bad" ? "error" : "default"}><AlertDescription>{message}</AlertDescription></Alert>
        ) : null}

        {mode === "bonus" ? (
          <div className="grid gap-3">
            <Field className="gap-1">
              <FieldLabel className="text-[10px] font-bold text-muted-foreground">學生（姓名／學號搜尋）</FieldLabel>
              <Input aria-label="搜尋學生" placeholder="輸入姓名或學號" value={search} onChange={(event) => setSearch(event.target.value)} />
            </Field>
            {search && !selectedStudent ? (
              <div className="ui-chips">
                {filteredStudents.slice(0, 12).map((s) => (
                  <Button key={s.id} type="button" size="sm" variant="outline" onClick={() => { setStudentId(s.id); setSearch(`${s.displayName} ${s.studentId ?? ""}`); }}>
                    {s.displayName}・{s.studentId}
                  </Button>
                ))}
                {filteredStudents.length === 0 ? <span className="text-[var(--ui-meta)] text-muted-foreground">找不到學生</span> : null}
              </div>
            ) : null}
            {selectedStudent ? (
              <div className="ui-locate">
                <div className="ui-locate-name">{selectedStudent.displayName}<span>{selectedStudent.studentId}</span></div>
                <Button variant="ghost" size="sm" type="button" onClick={() => { setStudentId(""); setSearch(""); }}>換人</Button>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2.5">
              <Field className="gap-1">
                <FieldLabel className="text-[10px] font-bold text-muted-foreground">日期</FieldLabel>
                <Input type="date" aria-label="加分日期" value={bonusDate} onChange={(event) => setBonusDate(event.target.value)} />
              </Field>
              <Field className="gap-1">
                <FieldLabel className="text-[10px] font-bold text-muted-foreground">加分目標</FieldLabel>
                <Select aria-label="加分目標" items={TARGETS} value={target} onValueChange={(value) => setTarget(value ?? "semester")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectPopup>{TARGETS.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectPopup>
                </Select>
              </Field>
            </div>

            {target === "assessment" ? (
              <Field className="gap-1">
                <FieldLabel className="text-[10px] font-bold text-muted-foreground">指定評量</FieldLabel>
                <Select aria-label="指定評量" items={assessments.map((a) => ({ label: `${a.title}（紙本 ${a.paperMaxScore}／系統 ${a.maxScore}）`, value: a.id }))} value={assessmentId} onValueChange={(value) => setAssessmentId(value ?? "")}>
                  <SelectTrigger><SelectValue placeholder="選擇評量" /></SelectTrigger>
                  <SelectPopup>{assessments.map((a) => <SelectItem key={a.id} value={a.id}>{a.title}（紙本 {a.paperMaxScore}／系統 {a.maxScore}）</SelectItem>)}</SelectPopup>
                </Select>
              </Field>
            ) : null}

            <Field className="gap-1">
              <FieldLabel className="text-[10px] font-bold text-muted-foreground">點數（{target === "assessment" ? "紙本尺度" : "系統尺度"}，可含小數）</FieldLabel>
              <Input inputMode="decimal" aria-label="加分點數" placeholder="例：0.5" value={points} onChange={(event) => setPoints(event.target.value)} />
            </Field>
            {bonusPreview ? <p className="m-0 text-[var(--ui-meta)] text-muted-foreground">{bonusPreview}</p> : null}

            <Field className="gap-1">
              <FieldLabel className="text-[10px] font-bold text-muted-foreground">加分原因（必填，進 audit）</FieldLabel>
              <Input aria-label="加分原因" placeholder="例：主動回答板書問題" value={bonusReason} onChange={(event) => setBonusReason(event.target.value)} />
            </Field>

            <Button size="lg" className="w-full" type="button" disabled={busy || !selectedStudent || (target === "assessment" && !assessmentId) || bonusReason.trim().length < 3} onClick={() => void submitBonus()}>
              {busy ? "送出中…" : "送出加分"}
            </Button>
          </div>
        ) : (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2.5">
              <Field className="gap-1">
                <FieldLabel className="text-[10px] font-bold text-muted-foreground">上課日期</FieldLabel>
                <Input type="date" aria-label="上課日期" value={attDate} onChange={(event) => setAttDate(event.target.value)} />
              </Field>
              <Field className="gap-1">
                <FieldLabel className="text-[10px] font-bold text-muted-foreground">模式</FieldLabel>
                <Select aria-label="出缺勤模式" items={[{ label: "缺席", value: "absent" }, { label: "遲到", value: "late" }]} value={attMode} onValueChange={(value) => setAttMode(value === "late" ? "late" : "absent")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectPopup><SelectItem value="absent">缺席</SelectItem><SelectItem value="late">遲到</SelectItem></SelectPopup>
                </Select>
              </Field>
            </div>
            <p className="m-0 text-[var(--ui-meta)] text-muted-foreground">
              掃到誰登記誰（{attMode === "absent" ? "缺席" : "遲到"}）。沒掃到的人不會被自動判定出席或缺席。
            </p>
            <ScanEngine tall autoStart paused={busy} accept={accept} onScan={(raw) => void recordScan(raw)} label="開啟相機點名" />
            {roster ? (
              <div className="ui-chips">
                <span className="ui-chip" aria-pressed>已登記 {roster.marked}</span>
                <span className="ui-chip">未判定 {roster.unjudged}</span>
                {roster.conflicts ? <span className="ui-chip" aria-pressed>歧義 {roster.conflicts}</span> : null}
              </div>
            ) : null}
            <div className="ui-acc">
              <details>
                <summary>該日名單／手動撤銷</summary>
                <div className="ui-acc-body">
                  {roster?.students.filter((row) => row.status && row.status !== "conflict").map((row) => (
                    <div key={row.student.id} className="flex items-center gap-2 text-sm">
                      <span>{row.student.displayName}</span>
                      <span className="font-mono text-[var(--ui-meta)] text-muted-foreground">{row.student.studentId}</span>
                      <span className="ui-chip" aria-pressed>{typeLabel(String(row.status))}</span>
                      {row.record ? <Button size="sm" variant="ghost" type="button" disabled={busy} onClick={() => void revokeRecord(row.record!.id)}>撤銷</Button> : null}
                    </div>
                  ))}
                  {roster && roster.marked === 0 ? <p className="m-0 text-[var(--ui-meta)] text-muted-foreground">本日尚無出缺勤登記。</p> : null}
                </div>
              </details>
            </div>
          </div>
        )}

        <Sheet open={Boolean(correction)} onOpenChange={(open) => { if (!open) setCorrection(null); }}>
          <SheetPopup side="bottom">
            <SheetHeader><SheetTitle>更正出缺勤</SheetTitle></SheetHeader>
            <div className="grid gap-3 px-5 pb-5">
              <p className="m-0 text-sm text-muted-foreground">
                這名學生該日已有「{correction ? typeLabel(correction.current) : ""}」，要改成「{typeLabel(attMode)}」。請填原因（會進 audit，舊事件保留）。
              </p>
              <Field>
                <FieldLabel htmlFor="att-correction-reason">更正原因（至少 3 字）</FieldLabel>
                <Input id="att-correction-reason" value={correction?.reason ?? ""} onChange={(event) => setCorrection((c) => c && { ...c, reason: event.target.value })} aria-label="更正原因" />
              </Field>
              <div className="flex gap-2.5">
                <Button variant="ghost" type="button" onClick={() => setCorrection(null)}>取消</Button>
                <Button variant="destructive" type="button" className="flex-1" disabled={busy || (correction?.reason.trim().length ?? 0) < 3} onClick={() => void confirmCorrection()}>
                  確認更正為{typeLabel(attMode)}
                </Button>
              </div>
            </div>
          </SheetPopup>
        </Sheet>
      </div>
    </>
  );
}

function targetLabel(target: string): string {
  return TARGETS.find((t) => t.value === target)?.label ?? target;
}
function typeLabel(type: string): string {
  return type === "absent" ? "缺席" : type === "late" ? "遲到" : type === "leave" ? "請假" : type;
}
