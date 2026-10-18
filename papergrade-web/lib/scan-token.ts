/**
 * 客戶端掃描值 → 裸短碼。
 *
 * 不 import `lib/domain/token`：那份模組頂層 import `node:crypto`，進客戶端
 * bundle 會炸。這裡只做「剝外殼」：`PGD:TOKEN`、完整網址、`/p/<token>` 路徑、
 * `ABC-DEF-G` 人眼格式都還原成大寫短碼；檢查碼由伺服器驗證
 * （`assertValidToken`），前端不複製校驗邏輯。回傳空字串代表這不是 PaperGrade 條碼。
 *
 * 手機登分（`components/mobile/mobile-scan.tsx`）與學生端掃自己的 QR 共用這一份，
 * 避免兩處對同一種紙本 payload 各寫一套剝殼規則。
 */
export const TOKEN_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{7,16}$/;

export function extractScannedToken(raw: string): string {
  let candidate = raw.trim().toUpperCase().replace(/^PGD:/, "");
  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).pathname.split("/").filter(Boolean).at(-1) ?? "";
    } catch {
      return "";
    }
  }
  if (candidate.startsWith("/")) candidate = candidate.split("/").filter(Boolean).at(-1) ?? "";
  const bare = candidate.replace(/[^0-9A-Z]/g, "");
  return TOKEN_PATTERN.test(bare) ? bare : "";
}
