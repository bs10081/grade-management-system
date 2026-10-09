"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { downloadCsv, gradesCsv, loadCourses, loadGradingList, type GradingList } from "./grading-list";

type Filter = "all" | "missing" | "locked";

const FILTERS: { id: Filter; label: (list: GradingList | null) => string }[] = [
  { id: "all", label: () => "全部" },
  { id: "missing", label: (list) => `缺登 ${list?.selected?.missingCount ?? 0}` },
  { id: "locked", label: (list) => `已鎖定 ${list?.selected?.lockedCount ?? 0}` },
];

/**
 * 手機「單」：這場評量的登分清單。
 *
 * 存在的理由：TA 掃到一半要知道「還剩誰」。列直接深連結回 `/m/scan?token=`，
 * 點一下就落點在該張紙本，不用重新掃。
 */
export function MobileList() {
  const params = useSearchParams();
  const assessmentId = params.get("assessmentId");
  const [data, setData] = useState<GradingList | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const courses = await loadCourses();
      if (!courses.length) {
        setError("你目前沒有参与的課程，請先確認身分。");
        return;
      }
      const courseId = params.get("courseId") ?? courses[0].id;
      setData(await loadGradingList(courseId, assessmentId));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }, [assessmentId, params]);

  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    if (filter === "missing") return data.rows.filter((row) => row.rowStatus === "missing");
    if (filter === "locked") return data.rows.filter((row) => row.rowStatus === "locked" || row.grade?.locked);
    return data.rows;
  }, [data, filter]);

  const selected = data?.selected;
  const progress = selected && selected.paperCount ? Math.round((selected.gradedCount / selected.paperCount) * 100) : 0;

  return (
    <>
      <div className="ui-statusline">
        <span className={`ui-dot ${selected && selected.missingCount ? "warn" : ""}`} />
        <span>{data?.course.name ?? "…"}</span>
        <span className="sep">｜</span>
        <span>{selected?.title ?? "選擇評量"}</span>
        <span className="grow">
          <span className="ui-ring" style={{ ["--ui-progress" as string]: `${progress}%` }}><i>{selected?.gradedCount ?? 0}</i></span>
          {selected?.paperCount ?? 0}
        </span>
      </div>

      <div className="ui-app-body scroll">
        {error ? (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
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
          <Button type="button" size="sm" variant="outline" onClick={() => void load()} disabled={busy}>{busy ? "載入中" : "重新載入"}</Button>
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
            <Link key={row.paperId} href={`/m/scan?token=${encodeURIComponent(row.token)}${assessmentId ? `&assessmentId=${encodeURIComponent(assessmentId)}` : ""}`} className="ui-progressrow" style={row.rowStatus === "missing" ? { borderColor: "#e6c9a5" } : undefined}>
              <div className="ui-progressrow-head">
                <span className={`ui-dot ${row.rowStatus === "missing" ? "warn" : row.grade?.locked ? "bad" : ""}`} />
                <span>{row.student.displayName}</span>
                <span className="font-mono text-[var(--ui-meta)] font-semibold text-muted-foreground">{row.student.studentId}</span>
                <b className="ml-auto font-heading text-[20px]">
                  {score ?? "—"}<span className="text-[var(--ui-meta)] font-semibold text-muted-foreground"> / {selected?.maxScore}</span>
                </b>
              </div>
              <div className="ui-bar"><i style={{ width: score == null || !selected ? 0 : `${Math.round((score / selected.maxScore) * 100)}%` }} /></div>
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
