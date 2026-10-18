import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { errors } from "@/lib/domain/errors";
import { configuredRepositoryAdapter, getPostgresPool } from "@/lib/repository/provider";
import type { Role, User } from "@/lib/domain/types";

/**
 * 帳號密碼登入（`PAPERGRADE_AUTH_MODE=local`）的憑證層。
 *
 * 為什麼是 scrypt 而不是 bcrypt/argon2：Node 內建就有 scrypt，不必多帶一個
 * native 依賴；scrypt 是 memory-hard，足以擋住離線字典攻擊。參數固定寫死在
 * `DEFAULT_PARAMS`，並由 `0012_local_credentials.sql` 的 CHECK 鎖住，避免
 * 「設定裡可以調弱」。要升級成本只能新增一組參數並在驗證時接受舊參數。
 *
 * 學生用 `student_id` 登入，教職人員用 `username` 登入；兩者都落在同一張
 * `user_credentials`，session 仍走 `web_sessions` 的伺服器端 opaque token。
 */

export const PASSWORD_ALGORITHM = "scrypt" as const;

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

const DEFAULT_PARAMS: ScryptParams = { cost: 16384, blockSize: 8, parallelization: 1, keyLength: 32 };

/** 帳號不存在時也要跑一次同成本的 scrypt，避免用回應時間枚舉帳號。 */
const DUMMY_PASSWORD = "papergrade-timing-equalizer";
const DUMMY_SALT = "0123456789abcdef0123456789abcdef";

export type ScryptParams = {
  cost: number;
  blockSize: number;
  parallelization: number;
  keyLength: number;
};

export interface CredentialRecord extends ScryptParams {
  salt: string;
  hash: string;
}

export interface CredentialSubject {
  userId: string;
  displayName: string;
  role: Role;
  username?: string;
  studentId?: string;
  hasCredential: boolean;
  updatedAt: string | null;
}

/** 注入點：pg Pool 與測試用的 PGlite 都提供這個最小介面。 */
export interface CredentialExecutor {
  query<T extends Record<string, unknown>>(statement: string, values?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>;
}

function assertPostgres(): void {
  if (configuredRepositoryAdapter() !== "postgres") {
    throw errors.configuration("帳號密碼登入需要 PostgreSQL 憑證儲存（PAPERGRADE_REPOSITORY=postgres）。");
  }
}

export function normalizeIdentifier(value: string): string {
  return value.trim().toLowerCase();
}

export function assertPasswordPolicy(password: string): void {
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) {
    throw errors.validation(`密碼至少需要 ${MIN_PASSWORD_LENGTH} 個字元。`);
  }
  if (length > MAX_PASSWORD_LENGTH) {
    throw errors.validation(`密碼最多 ${MAX_PASSWORD_LENGTH} 個字元。`);
  }
  if (!/\S/.test(password)) {
    throw errors.validation("密碼不能只有空白字元。");
  }
}

function deriveKey(password: string, saltHex: string, params: ScryptParams): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  scrypt(
    password.normalize("NFKC"),
    Buffer.from(saltHex, "hex"),
    params.keyLength,
    {
      N: params.cost,
      r: params.blockSize,
      p: params.parallelization,
      maxmem: 256 * params.cost * params.blockSize * (params.parallelization + 1),
    },
    (error, result) => {
      if (error) reject(error);
      else resolve((result as Buffer).toString("hex"));
    },
  );
  return promise;
}

export async function hashPassword(password: string): Promise<CredentialRecord> {
  assertPasswordPolicy(password);
  const salt = randomBytes(16).toString("hex");
  const hash = await deriveKey(password, salt, DEFAULT_PARAMS);
  return { salt, hash, ...DEFAULT_PARAMS };
}

export async function verifyPassword(password: string, record: CredentialRecord): Promise<boolean> {
  const candidate = Buffer.from(await deriveKey(password, record.salt, record), "hex");
  const stored = Buffer.from(record.hash, "hex");
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

let dummyHash: Promise<string> | undefined;

async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= deriveKey(DUMMY_PASSWORD, DUMMY_SALT, DEFAULT_PARAMS);
  await verifyPassword(password, {
    salt: DUMMY_SALT, hash: await dummyHash, ...DEFAULT_PARAMS,
  });
}

export async function upsertCredential(
  userId: string,
  password: string,
  db: CredentialExecutor = getPostgresPool(),
): Promise<void> {
  assertPostgres();
  assertPasswordPolicy(password);
  const user = await db.query<{ id: string; default_role: Role }>(
    "SELECT id, default_role FROM app_users WHERE id = $1", [userId],
  );
  if (!user.rowCount) throw errors.notFound(`使用者 ${userId}`);
  const record = await hashPassword(password);
  await db.query(
    `INSERT INTO user_credentials
       (user_id, algorithm, salt, cost, block_size, parallelization, key_length, hash, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
     ON CONFLICT (user_id) DO UPDATE SET
       algorithm = EXCLUDED.algorithm, salt = EXCLUDED.salt, cost = EXCLUDED.cost,
       block_size = EXCLUDED.block_size, parallelization = EXCLUDED.parallelization,
       key_length = EXCLUDED.key_length, hash = EXCLUDED.hash,
       updated_at = now(), last_verified_at = NULL`,
    [
      userId, PASSWORD_ALGORITHM, record.salt, record.cost, record.blockSize,
      record.parallelization, record.keyLength, record.hash,
    ],
  );
}

export async function setUsername(
  userId: string,
  username: string,
  db: CredentialExecutor = getPostgresPool(),
): Promise<void> {
  assertPostgres();
  const normalized = normalizeIdentifier(username);
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(normalized)) {
    throw errors.validation("帳號名稱只能使用小寫英數字與 . _ -，長度 3–64。");
  }
  const user = await db.query<{ id: string }>("SELECT id FROM app_users WHERE id = $1", [userId]);
  if (!user.rowCount) throw errors.notFound(`使用者 ${userId}`);
  const taken = await db.query<{ id: string }>(
    "SELECT id FROM app_users WHERE username = $1 AND id <> $2", [normalized, userId],
  );
  if (taken.rowCount) throw errors.validation(`帳號名稱 ${normalized} 已被使用。`);
  await db.query("UPDATE app_users SET username = $2 WHERE id = $1", [userId, normalized]);
}

export async function listCredentialSubjects(
  db: CredentialExecutor = getPostgresPool(),
): Promise<CredentialSubject[]> {
  assertPostgres();
  const result = await db.query<{
    id: string; display_name: string; default_role: Role; username: string | null;
    student_id: string | null; salt: string | null; updated_at: Date | string | null;
  }>(
    `SELECT u.id, u.display_name, u.default_role, u.username, u.student_id,
            c.salt, c.updated_at
     FROM app_users u
     LEFT JOIN user_credentials c ON c.user_id = u.id
     ORDER BY u.default_role, u.id`,
  );
  return result.rows.map((row) => ({
    userId: row.id,
    displayName: row.display_name,
    role: row.default_role,
    username: row.username ?? undefined,
    studentId: row.student_id ?? undefined,
    hasCredential: Boolean(row.salt),
    updatedAt: row.updated_at
      ? (row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at))
      : null,
  }));
}

/**
 * 以 `username`（教職）或 `student_id`（學生）換得登入身分。
 * 帳號不存在與密碼錯誤一律回同一個 `UNAUTHENTICATED`，且兩者耗时相同。
 */
export async function authenticateLocalUser(
  identifier: string,
  password: string,
  db: CredentialExecutor = getPostgresPool(),
): Promise<User> {
  assertPostgres();
  const normalized = normalizeIdentifier(identifier);
  if (!normalized || !password) throw errors.unauthenticated();
  const result = await db.query<{
    id: string; display_name: string; default_role: Role; student_id: string | null;
    salt: string | null; cost: number | null; block_size: number | null;
    parallelization: number | null; key_length: number | null; hash: string | null;
  }>(
    `SELECT u.id, u.display_name, u.default_role, u.student_id,
            c.salt, c.cost, c.block_size, c.parallelization, c.key_length, c.hash
     FROM app_users u
     LEFT JOIN user_credentials c ON c.user_id = u.id
     WHERE u.username = $1 OR u.student_id = $1
     LIMIT 1`,
    [normalized],
  );
  const row = result.rows[0];
  if (!row || !row.salt || !row.hash) {
    await verifyAgainstDummy(password);
    throw errors.unauthenticated();
  }
  const record: CredentialRecord = {
    salt: row.salt,
    hash: row.hash,
    cost: Number(row.cost),
    blockSize: Number(row.block_size),
    parallelization: Number(row.parallelization),
    keyLength: Number(row.key_length),
  };
  const verified = await verifyPassword(password, record);
  if (!verified) throw errors.unauthenticated();
  await db.query("UPDATE user_credentials SET last_verified_at = now() WHERE user_id = $1", [row.id]);
  return {
    id: row.id,
    displayName: row.display_name,
    role: row.default_role,
    studentId: row.student_id ?? undefined,
  };
}

/** 產生給學生的初始密碼：排除易混淆字元，與 token alphabet 同一套風格。 */
export function generateInitialPassword(length = 12): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const pick = (source: string) => source[randomInt(source.length)];
  const characters = [pick(digits), pick(letters), pick(letters)];
  while (characters.length < length) characters.push(pick(alphabet));
  return characters.join("");
}
