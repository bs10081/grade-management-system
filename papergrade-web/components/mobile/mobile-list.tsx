"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { saveMobileContext } from "@/components/mobile-settings";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BrandButton } from "@/components/brand-button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  downloadCsv,
  gradesCsv,
  loadCourses,
  loadGradingList,
  type Course,
  type GradingList,
} from "./grading-list";

type Filter = "all" | "missing" | "locked";

const FILTERS: { id: Filter; label: (list: GradingList | null) => string }[] = [
  { id: "all", label: () => "全部" },
  { id: "missing", label: (list) => `缺登 ${list?.selected?.missingCount ?? 0}` },
  { id: "locked", label: (list) => `已鎖定 ${list?.selected?.lockedCount ?? 0}` },
];

/**
 * 手機「評量清單」hub：選課／選場＋該場登分明細＋匯出，全部在同一處。
 *
 * 合併了過去的「鎖定評量」與「登分清單」：兩邊本來都是「評量清單＋進度」，
 * 只差一個能切場、一個有明細。這裡切場用 chips（第 5 週 ↔ 第 4 週直接點），
 * 「掃描這場」是明確按鈕（鎖定該場再進相機），不會點了就跳走。
 * 列深連結回 `/m/scan?token=`，點一下就落點在該張紙本，不用重新掃。
 */
export function MobileList() {
  const router = useRouter();
  const params = useSearchParams();
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseId, setCourseId] = useState<string | null>(params.get("courseId"));
  const [assessmentId, setAssessmentId] = useState<string | null>(params.get("assessmentId"));
  const [data, setData] = useState<GradingList | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadCourses()
      .then((cs) => {
        if (cancelled) return;
        setCourses(cs);
        if (!courseId && cs.length) setCourseId(cs[0].id);
      })
      .catch((reason) => {
        if (!cancelled) setError((reason as Error).message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    if (!courseId) return;
    setBusy(true);
    setError("");
    try {
      setData(await loadGradingList(courseId, assessmentId));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }, [courseId, assessmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    if (filter === "missing") return data.rows.filter((row) => row.rowStatus === "missing");
    if (filter === "locked") return data.rows.filter((row) => row.rowStatus === "locked" || row.grade?.locked);
    return data.rows;
  }, [data, filter]);

  const selected = data?.selected;
  const progress = selected && selected.paperCount ? Math.round((selected.gradedCount / selected.paperCount) * 100) : 0;

  function scanThis() {
    if (!selected || !courseId) return;
    saveMobileContext({ courseId, assessmentId: selected.id, title: selected.title });
    router.push(`/m/scan?assessmentId=${encodeURIComponent(selected.id)}&courseId=${encodeURIComponent(courseId)}`);
  }

  return (
    <>
      <div className="ui-statusline">
        <span className={`ui-dot ${selected && selected.missingCount ? "warn" : ""}`} />
        <span>{data?.course.name ?? "…"}</span>
        <span className="sep">｜</span>
        <span>{selected?.title ?? "選擇評量"}</span>
        <span className="grow">
          <span className="ui-ring" style={{ ["--ui-progress" as string]: `${progress}%` }}>
            <i>{selected?.gradedCount ?? 0}</i>
          </span>
          {selected?.paperCount ?? 0}
        </span>
      </div>

      <div className="ui-app-body scroll">
        {error ? (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <div className="grid gap-2.5">
          {courses.length > 1 ? (
            <Field className="gap-1">
              <FieldLabel className="text-[10px] font-bold text-muted-foreground">課程</FieldLabel>
              <Select
                aria-label="課程"
                items={courses.map((course) => ({ label: `${course.term}｜${course.name}`, value: course.id }))}
                value={courseId ?? ""}
                onValueChange={(value) => {
                  setCourseId(value ?? "");
                  setAssessmentId(null);
                }}
              >
                <SelectTrigger><SelectValue placeholder="選擇課程" /></SelectTrigger>
                <SelectPopup>
                  {courses.map((course) => (
                    <SelectItem key={course.id} value={course.id}>{course.term}｜{course.name}</SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
          ) : null}

          <Field className="gap-1">
            <FieldLabel className="text-[10px] font-bold text-muted-foreground">評量</FieldLabel>
            <Select
              aria-label="評量"
              items={(data?.assessments ?? []).map((assessment) => ({
                label: `${assessment.title}（${assessment.gradedCount}/${assessment.paperCount}）`,
                value: assessment.id,
              }))}
              value={selected?.id ?? ""}
              onValueChange={(value) => setAssessmentId(value ?? null)}
            >
              <SelectTrigger><SelectValue placeholder={data ? "選擇評量" : "載入中…"} /></SelectTrigger>
              <SelectPopup>
                {(data?.assessments ?? []).map((assessment) => (
                  <SelectItem key={assessment.id} value={assessment.id}>
                    {assessment.title}（{assessment.gradedCount}/{assessment.paperCount}）
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Field>
        </div>

        {selected ? (
          <BrandButton size="lg" className="w-full" onClick={scanThis}>
            掃描這場
          </BrandButton>
        ) : null}

        <div className="ui-chips">
          {FILTERS.map((item) => (
            <Button
              key={item.id}
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
              className="rounded-full aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
            >
              {item.label(data)}
            </Button>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
            {busy ? "載入中" : "重新載入"}
          </Button>
        </div>

        {!data && !error ? <p className="text-muted-foreground">載入清單中…</p> : null}

        {data && rows.length === 0 ? (
          <Alert>
            <AlertDescription>這個篩選條件下沒有紙本。</AlertDescription>
          </Alert>
        ) : null}

        {rows.map((row) => {
          const score = row.grade?.score;
          return (
            <Link
              key={row.paperId}
              href={`/m/scan?token=${encodeURIComponent(row.token)}${selected ? `&assessmentId=${encodeURIComponent(selected.id)}` : ""}`}
              className="ui-progressrow"
              style={row.rowStatus === "missing" ? { borderColor: "#e6c9a5" } : undefined}
            >
              <div className="ui-progressrow-head">
                <span className={`ui-dot ${row.rowStatus === "missing" ? "warn" : row.grade?.locked ? "bad" : ""}`} />
                <span>{row.student.displayName}</span>
                <span className="font-mono text-[var(--ui-meta)] font-semibold text-muted-foreground">{row.student.studentId}</span>
                <b className="ml-auto font-heading text-[20px]">
                  {score ?? "—"}
                  <span className="text-[var(--ui-meta)] font-semibold text-muted-foreground"> / {selected?.maxScore}</span>
                </b>
              </div>
              <div className="ui-bar">
                <i style={{ width: score == null || !selected ? 0 : `${Math.round((score / selected.maxScore) * 100)}%` }} />
              </div>
              <div className="ui-progressrow-note">
                <span className="font-mono">{row.token}</span>
                {" · "}
                {row.rowStatus === "missing" ? "未登分" : row.grade?.locked ? "已鎖定（需走改分審核）" : `v${row.grade?.version} · ${row.grade?.status}`}
              </div>
            </Link>
          );
        })}

        <div className="ui-acc">
          <details>
            <summary>輸出這場評量</summary>
            <div className="ui-acc-body">
              <p className="m-0 text-muted-foreground">匯出目前清單（含缺登列）為 CSV，欄位對齊 `scripts/import_la_grades.py`。</p>
              <Button
                variant="outline"
                type="button"
                className="w-full"
                disabled={!data || !selected}
                onClick={() => {
                  if (!data || !selected) return;
                  downloadCsv(`${data.course.name}-${selected.title}.csv`, gradesCsv(data.rows, selected));
                }}
              >
                匯出 CSV（{data?.rows.length ?? 0} 列）
              </Button>
            </div>
          </details>
        </div>
      </div>
    </>
  );
}
