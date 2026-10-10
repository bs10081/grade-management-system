"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client-api";
import { saveMobileContext } from "@/components/mobile-settings";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { BrandButton } from "@/components/brand-button";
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

/** 鎖定選項：grading-list 摘要 + 所屬課程。 */
type AssessmentOption = GradingListAssessment & {
  courseId: string;
  courseName: string;
  courseTerm: string;
};

/**
 * 手機入口屏。QR 自帶課程／評量／學生資訊，所以**預設直接掃描**（自動定位），
 * 不必先選場。「鎖定一場」是選擇性的專注模式：只接受該場 token、顯示該場進度，
 * 適合整班掃同一場。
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
      <h1 className="mb-1.5 font-heading text-[var(--ui-h1)]">掃描登分</h1>
      <p className="mb-4 text-[var(--ui-meta)] text-muted-foreground">
        紙本 QR 自帶課程、評量與學生資訊——直接掃就會自動定位，不必先選場。
      </p>

      {error ? (
        <Alert variant="error" className="mb-3">
          <AlertDescription>✗ {error}</AlertDescription>
        </Alert>
      ) : null}

      <BrandButton size="lg" className="mb-6 w-full" onClick={() => router.push("/m/scan")}>
        直接掃描
      </BrandButton>

      <div className="ui-pick-section">
        <p className="eyebrow">或鎖定一場（追蹤該場進度）</p>
        {!options && !error ? (
          <div className="grid grid-cols-[1fr_2fr] gap-[18px]" aria-label="載入中">
            <Skeleton className="h-[120px] rounded-xl" />
            <Skeleton className="h-[120px] rounded-xl" />
          </div>
        ) : (
          options?.map((option) => (
            <button
              key={option.id}
              type="button"
              className="ui-pick-opt"
              onClick={() => {
                // 鎖定 = 寫下裝置上下文；「單」「包」都服從這一場。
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
      </div>

      <div className="ui-acc">
        <details>
          <summary>沒有相機：輸入紙本短碼</summary>
          <form className="ui-acc-body" onSubmit={onTokenForm}>
            <p className="m-0 text-[var(--ui-meta)] text-muted-foreground">
              直接輸入紙本短碼（7–16 字元，可含中線），掃描器會自己定位到該場。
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
    </div>
  );
}
