export class DomainError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export const errors = {
  unauthenticated: () => new DomainError("UNAUTHENTICATED", 401, "請先登入。"),
  forbidden: () => new DomainError("FORBIDDEN", 403, "你沒有執行此操作的權限。"),
  tokenNotFound: () => new DomainError("TOKEN_NOT_FOUND", 404, "找不到這份紙本。"),
  tokenRevoked: () => new DomainError("TOKEN_REVOKED", 410, "此紙本已作廢。"),
  invalidToken: () => new DomainError("INVALID_TOKEN", 400, "token 格式或檢查碼錯誤。"),
  invalidScoreCode: () => new DomainError("INVALID_SCORE_CODE", 400, "不是有效的成績條碼。"),
  invalidHost: (host: string) =>
    new DomainError("INVALID_HOST", 400, "此主機名稱不在允許清單（PAPERGRADE_ALLOWED_HOSTS）內。", { host }),
  overwriteRequired: (details: Record<string, unknown>) =>
    new DomainError("OVERWRITE_CONFIRMATION_REQUIRED", 409, "此成績已存在，覆寫前必須明確確認。", details),
  versionConflict: (details: Record<string, unknown>) =>
    new DomainError("VERSION_CONFLICT", 409, "成績已被其他人更新，請重新載入。", details),
  idempotencyMismatch: () =>
    new DomainError("IDEMPOTENCY_MISMATCH", 409, "同一冪等鍵不可搭配不同內容。"),
  validation: (message: string, details: Record<string, unknown> = {}) =>
    new DomainError("VALIDATION_ERROR", 400, message, details),
  configuration: (message: string, details: Record<string, unknown> = {}) =>
    new DomainError("CONFIGURATION_ERROR", 500, message, details),
  rateLimited: (retryAfter: number) =>
    new DomainError("RATE_LIMITED", 429, "請求過於頻繁，請稍後再試。", { retryAfter }),
  courseLocked: (details: Record<string, unknown> = {}) =>
    new DomainError("COURSE_LOCKED", 423, "課程已鎖定，暫停所有成績與政策異動。", details),
  gradeLocked: (details: Record<string, unknown> = {}) =>
    new DomainError("GRADE_LOCKED", 423, "成績已鎖定；老師須先解鎖，助教可提出改分申請。", details),
  pendingRequestExists: (details: Record<string, unknown> = {}) =>
    new DomainError("PENDING_REQUEST_EXISTS", 409, "此成績已有待審改分申請。", details),
  notFound: (entity: string) => new DomainError("NOT_FOUND", 404, `找不到 ${entity}。`),
};
