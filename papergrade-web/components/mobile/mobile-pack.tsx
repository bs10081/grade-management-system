"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { loadMobileContext, loadMobileSettings, saveMobileSettings, type MobileSettings } from "../mobile-settings";
import { loadCourses, loadGradingList, gradesCsv, downloadCsv, type GradingList } from "./grading-list";

/**
 * 手機「包」：輸出、掃描設定、測試工具。
 *
 * 三群分開的理由：輸出是正式流程、設定是裝置偏好、測試工具不該出現在正式流程裡，
 * 所以測試工具必須先明確開啟「測試模式」才露出，且破壞性動作要二次確認。
 */
export function MobilePack() {
  const [settings, setSettings] = useState<MobileSettings | null>(null);
  const [data, setData] = useState<GradingList | null>(null);
  const [error, setError] = useState("");
  const [testMode, setTestMode] = useState(false);
  const [armClear, setArmClear] = useState(false);
  const [exported, setExported] = useState("");

  useEffect(() => {
    setSettings(loadMobileSettings());
    (async () => {
      try {
        const courses = await loadCourses();
        if (!courses.length) {
          setError("你目前沒有參與的課程，請先確認身分。");
          return;
        }
        // 服從 /m 選定的評量；沒有上下文才退回第一門課。
        const context = loadMobileContext();
        const course = courses.find((item) => item.id === context?.courseId) ?? courses[0];
        setData(await loadGradingList(course.id, context?.assessmentId));
      } catch (reason) {
        setError((reason as Error).message);
      }
    })();
  }, []);

  const patch = useCallback((next: Partial<MobileSettings>) => {
    setSettings((current) => {
      if (!current) return current;
      const merged = { ...current, ...next };
      saveMobileSettings(merged);
      return merged;
    });
  }, []);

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
        {error ? <p className="notice danger">{error}</p> : null}

        <div className="ui-acc">
          <details open>
            <summary>輸出</summary>
            <div className="ui-acc-body">
              <p className="muted" style={{ margin: 0 }}>
                目前評量：<b>{selected?.title ?? "（未選）"}</b>
                {" · "}
                {selected ? `${selected.gradedCount}/${selected.paperCount} 已登，缺 ${selected.missingCount}` : ""}
              </p>
              <button
                className="button secondary full"
                type="button"
                disabled={!data || !selected}
                onClick={() => {
                  if (!data || !selected) return;
                  downloadCsv(`${data.course.name}-${selected.title}.csv`, gradesCsv(data.rows, selected));
                  setExported(`✓ 已匯出 ${data.rows.length} 列（含缺登列）`);
                }}
              >
                匯出成績 CSV（{data?.rows.length ?? 0} 列）
              </button>
              {exported ? <p className="notice success" style={{ margin: 0 }}>{exported}</p> : null}
              <p className="muted" style={{ margin: 0, fontSize: "var(--ui-meta)" }}>
                欄位：<code className="mono">student_no, student_name, assessment_code, token, score, max_score, status, version, row_status</code>；UTF-8 BOM，Excel 直接可開。
              </p>
            </div>
          </details>

          <details>
            <summary>掃描設定（存在這支手機）</summary>
            <div className="ui-acc-body">
              {settings ? (
                <>
                  <label style={{ display: "grid", gap: 5 }}>
                    <span className="muted">同一掃描值的最小間隔（ms）</span>
                    <input
                      type="number"
                      min={300}
                      max={5000}
                      step={100}
                      value={settings.debounceMs}
                      aria-label="防重間隔"
                      onChange={(event) => patch({ debounceMs: Math.min(5000, Math.max(300, Number(event.target.value) || 1500)) })}
                    />
                  </label>
                  <div className="ui-chips">
                    <button type="button" aria-pressed={settings.beep} onClick={() => patch({ beep: !settings.beep })}>
                      提示音：{settings.beep ? "開" : "關"}
                    </button>
                    <button type="button" aria-pressed={settings.privacy} onClick={() => patch({ privacy: !settings.privacy })}>
                      投影隱私（遮蔽姓名）：{settings.privacy ? "開" : "關"}
                    </button>
                  </div>
                  <p className="muted" style={{ margin: 0, fontSize: "var(--ui-meta)" }}>
                    設定只存在這支手機的 localStorage；成績與清單一律以伺服器為準。
                  </p>
                </>
              ) : <p className="muted">載入設定中…</p>}
            </div>
          </details>

          <details className="ui-toolgroup" open={testMode}>
            <summary>測試工具（需開啟測試模式）</summary>
            <div className="ui-acc-body">
              <button className="button button-tool" type="button" aria-pressed={testMode} onClick={() => { setTestMode(!testMode); setArmClear(false); }}>
                {testMode ? "關閉測試模式" : "開啟測試模式"}
              </button>
              {testMode ? (
                <>
                  <p className="muted" style={{ margin: 0, fontSize: "var(--ui-meta)" }}>
                    以下動作只影響測試資料，正式登分不受影響。
                  </p>
                  <div className="button-row">
                    <Link className="button ghost" href="/m/scan?token=PGD%3ATEST0000">模擬非本評量 token</Link>
                    <Link className="button ghost" href="/ta/score-sheet">1–10 分 A4 Code128 表</Link>
                  </div>
                  <button
                    className="button danger full"
                    type="button"
                    aria-pressed={armClear}
                    onClick={() => {
                      if (!armClear) { setArmClear(true); return; }
                      setArmClear(false);
                      setError("此 App 沒有批次清除成績的 API（成績採 append-only 稽核，屬治理權限）。請到桌面控制台逐筆處理。");
                    }}
                  >
                    {armClear ? "再點一次確認：清除全部成績" : "清除全部成績（二次確認）"}
                  </button>
                  <p className="notice neutral" style={{ margin: 0 }}>
                    成績寫入採 append-only 稽核，手機端不提供批次清除；需要逐筆處理請到桌面控制台。
                  </p>
                </>
              ) : (
                <p className="muted" style={{ margin: 0, fontSize: "var(--ui-meta)" }}>測試工具預設隱藏，避免在教室裡誤點。</p>
              )}
            </div>
          </details>
        </div>

        <div className="ui-chips">
          <Link href="/m" className="ui-chip" aria-pressed>換評量</Link>
          <Link href="/m/scan" className="ui-chip" aria-pressed>回掃描</Link>
          <Link href="/m/list" className="ui-chip" aria-pressed>看清單</Link>
        </div>
      </div>
    </>
  );
}
