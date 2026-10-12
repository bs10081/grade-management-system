import { errors } from "./errors";

/**
 * 固定小數處理：加分與分數以 0.01 為單位的「整數刻度」累加，
 * 避免 0.1 + 0.2 型浮點漂移在多次加分後污染總成績。
 *
 * 規則：
 * - 輸入點數最多一位小數（+0.5 ✓、+0.25 ✗）。
 * - 入帳值（含紙本→系統換算）一律舍到兩位小數，之後只用整數刻度相加。
 * - 顯示層才把刻度轉回數字。
 */
export const SCORE_TICKS = 100;

/** 數字 → 0.01 整數刻度（入帳值必須已在兩位小數網格上）。 */
export function toTicks(value: number): number {
  if (!Number.isFinite(value)) throw errors.validation("分數必須是有限數字。");
  return Math.round(value * SCORE_TICKS);
}

/** 刻度 → 數字（顯示用）。 */
export function fromTicks(ticks: number): number {
  return ticks / SCORE_TICKS;
}

/**
 * 驗證並解析使用者輸入的加分點數：正數、最多一位小數、單筆 ≤ 100。
 * 回傳以 0.1 為單位的整數（+0.5 → 5）。
 */
export function parsePointTenths(value: number): number {
  if (!Number.isFinite(value)) throw errors.validation("加分必須是數字。");
  const tenths = Math.round(value * 10);
  if (Math.abs(value * 10 - tenths) > 1e-6) {
    throw errors.validation("加分最多支援一位小數（例 +0.5）。");
  }
  if (tenths <= 0) throw errors.validation("加分必須是正數；要取消請用撤銷，不提供負分。");
  if (tenths > 1000) throw errors.validation("單筆加分不得超過 100。");
  return tenths;
}

/** 舍到兩位小數（入帳前的最後一步）。 */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * SCORE_TICKS) / SCORE_TICKS;
}
