"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client-api";
import { saveMobileContext } from "@/components/mobile-settings";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

type Course = { id: string; name: string; term: string; role: string };

/** grading-list API 回傳的單場評量摘要（不含課程欄位）。 */
type GradingListAssessment = {
  id: string;
  title: string;
  category: string;
  maxScore: number;
  assessmentDate: string | null;
  resultsState: string;
  paperCount: number;
  gradedCount: number;
  missingCount: number;
};

/** 入口屏選項：grading-list 摘要 + 所屬課程。 */
type AssessmentOption = GradingListAssessment & {
  courseId: string;
  courseName: string;
  courseTerm: string;
};

/**
 * 手機入口屏（選評量）：TA 開 App 先選「這場評量」，再進掃描。
 *
 * 資料來源：`/api/courses` → 每門課 `GET /api/staff/grading-list?courseId=`，
 * 把該名下的評量攤平成選項（含登分進度）。locked mode：載入後掃描器只接受
 * 該場評量的 token；成績存在該評量自己的命名空間。
 */
export default function MobileEntryPage() {
  const router = useRouter();
  const [options, setOptions] = useState<AssessmentOption[] | null>(null);
  const [error, setError] = useState("");
  const [tokenInput, setTokenInput] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const courses = await apiFetch<Course[]>("/api/courses");
        const lists = await Promise.all(
          courses.map((course) =>
            apiFetch<{ assessments: GradingListAssessment[] }>(`/api/staff/grading-list?courseId=${encodeURIComponent(course.id)}`),
          ),
        );
        if (cancelled) return;
        const merged: AssessmentOption[] = lists.flatMap((list, index) =>
          list.assessments.map((assessment) => ({
            ...assessment,
            courseId: courses[index].id,
            courseName: courses[index].name,
            courseTerm: courses[index].term,
          })),
        );
        setOptions(merged);
      } catch (reason) {
        if (!cancelled) setError((reason as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function onTokenForm(event: FormEvent) {
    event.preventDefault();
    const token = tokenInput.trim().toUpperCase().replace(/-/g, "");
    if (!token) return;
    router.push(`/m/scan?token=${encodeURIComponent(token)}`);
  }

  return (
    <div className="ui-pick px-0.5 py-1">
      <p className="eyebrow">TA · 手機登分</p>
      <h1 className="mb-1.5 font-heading text-[var(--ui-h1)]">選擇這場評量</h1>
      <p className="mb-3.5 text-[var(--ui-meta)] text-muted-foreground">
        載入後掃描器只接受該場 token（locked mode）；成績存在該評量自己的命名空間。
      </p>

      {error ? (
        <Alert variant="error">
          <AlertDescription>✗ {error}</AlertDescription>
        </Alert>
      ) : null}
      {!options && !error ? (
        <div className="grid grid-cols-[1fr_2fr] gap-[18px]" aria-label="載入中">
          <Skeleton className="h-[280px] rounded-xl" />
          <Skeleton className="h-[280px] rounded-xl" />
        </div>
      ) : (
        options?.map((option) => (
          <button
            key={option.id}
            type="button"
            className="ui-pick-opt"
            onClick={() => {
              // 選評量 = 寫下裝置上下文；「單」「包」都服從這一場。
              saveMobileContext({ courseId: option.courseId, assessmentId: option.id, title: option.title });
              router.push(`/m/scan?assessmentId=${encodeURIComponent(option.id)}&courseId=${encodeURIComponent(option.courseId)}`);
            }}
          >
            <span className="grid min-w-0 gap-0.5">
              <b>{option.courseName} {option.title}</b>
              <small>
                {option.courseTerm}・{option.category}・滿分 {option.maxScore}
                {option.assessmentDate ? `・${option.assessmentDate.slice(0, 10)}` : ""}
              </small>
            </span>
            <span className="ui-pick-count">{option.gradedCount}/{option.paperCount}</span>
          </button>
        ))
      )}

      <div className="ui-acc">
        <details>
          <summary>用別的方式帶入</summary>
          <form className="ui-acc-body" onSubmit={onTokenForm}>
            <p className="m-0 text-[var(--ui-meta)] text-muted-foreground">
              直接輸入紙本短碼（7–16 字元，可含中線），跳過選評量；掃描器會自己定位到該場。
            </p>
            <div className="flex items-center gap-2">
              <Input
                className="flex-1 font-mono"
                value={tokenInput}
                onChange={(event) => setTokenInput(event.target.value)}
                placeholder="例：Q5X-9CV-2JRLW"
                autoCapitalize="characters"
                autoCorrect="off"
              />
              <Button variant="outline" type="submit">帶入</Button>
            </div>
          </form>
        </details>
      </div>

      <Alert>
        <AlertDescription>⚠ 鎖定模式：進入掃描頁後，非本評量的 token 會被拒絕並提示「非本評量」；要換場請回到這裡重選。</AlertDescription>
      </Alert>
    </div>
  );
}
