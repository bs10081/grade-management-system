import type { Assessment } from "./types";

/**
 * 紙本尺度 ↔ 系統尺度。
 *
 * `maxScore` 是成績簿尺度（總成績、預警線、CSV 都用它）；
 * `paperMaxScore` 是印在紙上的尺度（助教掃的 Code128、學生紙上分數都用它）。
 * 學習單印 10 分、成績簿記 100 分就是靠這一層對齊，兩邊都不用妥協。
 *
 * `paperMaxScore` 缺省（NULL）代表紙本尺度等於系統尺度：既有評量行為完全不變。
 */
export interface ScoreScale {
  /** 系統／成績簿滿分。 */
  systemMaxScore: number;
  /** 紙本滿分（等於系統滿分時代表沒有映射）。 */
  paperMaxScore: number;
  /** 是否真的存在映射（紙本尺度 ≠ 系統尺度）。 */
  mapped: boolean;
  /** 紙本分數 → 系統分數。 */
  toSystem(paperScore: number): number;
  /** 系統分數 → 紙本分數（顯示用；不保證整數）。 */
  toPaper(systemScore: number): number;
}

export function scoreScale(assessment: Pick<Assessment, "maxScore" | "paperMaxScore">): ScoreScale {
  const systemMaxScore = assessment.maxScore;
  const paperMaxScore = assessment.paperMaxScore ?? assessment.maxScore;
  const ratio = systemMaxScore / paperMaxScore;
  return {
    systemMaxScore,
    paperMaxScore,
    mapped: paperMaxScore !== systemMaxScore,
    toSystem: (paperScore) => paperScore * ratio,
    toPaper: (systemScore) => systemScore / ratio,
  };
}

/** 登分輸入的界線永遠是紙本尺度。 */
export function paperScoreRange(assessment: Pick<Assessment, "maxScore" | "paperMaxScore">) {
  const { paperMaxScore, mapped } = scoreScale(assessment);
  return {
    max: paperMaxScore,
    mapped,
    message: mapped
      ? `紙本分數必須介於 0 與 ${paperMaxScore} 之間（紙本 ${paperMaxScore} 分制，系統按 ${assessment.maxScore} 分制計）。`
      : `成績必須介於 0 與 ${paperMaxScore} 之間。`,
  };
}
