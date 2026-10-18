import { randomBytes } from "node:crypto";
import { errors } from "./errors";

/*
 * 兩代 token 格式共存，由長度判別：
 *
 *   current  11 字元 = 10 body + 1 Damm 檢查碼，字元集 32 個（含 L）
 *   legacy    7 字元 =  6 body + 1 位置加權檢查碼，字元集 31 個（無 L）
 *
 * legacy 是 `scripts/papergrade_tokens.py` / `papergrade-demo/app.js` 的演算法，
 * 已印好收回來的紙本（例 `LA-W05` 第 5 週學習單）用的就是它，必須能掃得進。
 * 新產生的紙本一律走 current：legacy 的 token 可由 `mint_token(code, n)` 從評量代碼
 * 推導出全班每一張（含未來印的），且代碼就印在紙上、演算法連同掃描頁送到每台裝置，
 * 任何掃過自己那張紙的學生都能算出全班 token。current 用 randomBytes，不可推導。
 */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LEGACY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const CURRENT_BODY_LENGTH = 10;
export const LEGACY_BODY_LENGTH = 6;

export type TokenFormat = "current" | "legacy";

/*
 * Generalized Damm quasigroup over GF(2^5).
 *
 * Values are five-bit field elements. Multiplication by x is reduced with the
 * irreducible polynomial x^5 + x^2 + 1. The operation q(a, b) = x(a XOR b)
 * is a Latin square with a zero diagonal and detects every single-symbol error
 * and every adjacent transposition of two different symbols.
 */
function multiplyByX(value: number): number {
  const shifted = value << 1;
  return ((shifted & 0b1_1111) ^ (value & 0b1_0000 ? 0b0_0101 : 0));
}

function quasigroup(left: number, right: number): number {
  return multiplyByX(left ^ right);
}

function checkIndex(body: string): number {
  return [...body].reduce((interim, character) => {
    const value = ALPHABET.indexOf(character);
    if (value < 0) throw errors.invalidToken();
    return quasigroup(interim, value);
  }, 0);
}

/** legacy 檢查碼：位置加權 `sum(index(ch) * (i + 1)) % 31`。 */
function legacyCheckChar(body: string): string {
  let total = 0;
  for (const [index, character] of [...body].entries()) {
    const value = LEGACY_ALPHABET.indexOf(character);
    if (value < 0) throw errors.invalidToken();
    total = (total + value * (index + 1)) % LEGACY_ALPHABET.length;
  }
  return LEGACY_ALPHABET[total];
}

export function tokenFromBody(body: string): string {
  const normalized = body.toUpperCase();
  return `${normalized}${ALPHABET[checkIndex(normalized)]}`;
}

/** 產生 current 格式（新紙本專用）。 */
export function generateOpaqueToken(bodyLength = CURRENT_BODY_LENGTH): string {
  const bytes = randomBytes(bodyLength);
  const body = [...bytes]
    .map((byte) => ALPHABET[byte % ALPHABET.length])
    .join("");
  return tokenFromBody(body);
}

export function normalizeScannedToken(input: string): string {
  const trimmed = input.trim();
  let candidate = trimmed;
  try {
    const url = new URL(trimmed);
    candidate = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  } catch {
    // Keyboard-wedge scanners commonly emit only the token.
  }
  // 紙本人眼碼每 3 字元插一個連字號（9R9-JDG-W / Q5X-9CV-2JRLW），
  // QR payload 帶 PGD: 前綴；兩者都要在驗碼前剝除。
  return candidate.replace(/^PGD:/i, "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

/** 由長度判別格式；非兩代長度一律視為無效。 */
export function tokenFormatOf(token: string): TokenFormat {
  if (token.length === CURRENT_BODY_LENGTH + 1) return "current";
  if (token.length === LEGACY_BODY_LENGTH + 1) return "legacy";
  throw errors.invalidToken();
}

/** 驗碼並回傳大寫短碼；同時接受 current 與 legacy 兩代紙本。 */
export function assertValidToken(input: string): string {
  const token = normalizeScannedToken(input);
  const body = token.slice(0, -1);
  if (tokenFormatOf(token) === "current") {
    if (token !== tokenFromBody(body)) throw errors.invalidToken();
    return token;
  }
  if (token !== `${body}${legacyCheckChar(body)}`) throw errors.invalidToken();
  return token;
}

export function parseScoreCode(input: string): number {
  const match = input.trim().toUpperCase().match(/^PGSCORE:(\d{1,3})$/);
  if (!match) throw errors.invalidScoreCode();
  return Number(match[1]);
}
