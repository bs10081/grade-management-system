import * as oidc from "openid-client";
import { errors } from "@/lib/domain/errors";
import { configuredRepositoryAdapter } from "@/lib/repository/provider";

export type AuthenticationMode = "demo" | "oidc";

declare global {
  var __papergradeOidcConfiguration: Promise<oidc.Configuration> | undefined;
}

export function configuredAuthenticationMode(): AuthenticationMode {
  const value = process.env.PAPERGRADE_AUTH_MODE?.trim().toLowerCase();
  if (!value) return process.env.PAPERGRADE_OIDC_ISSUER ? "oidc" : "demo";
  if (value !== "demo" && value !== "oidc") {
    throw errors.configuration("PAPERGRADE_AUTH_MODE 只能是 demo 或 oidc。");
  }
  return value;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw errors.configuration(`${name} 尚未設定。`);
  return value;
}

export function applicationBaseUrl(): URL {
  const url = new URL(required("PAPERGRADE_BASE_URL"));
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw errors.configuration("PAPERGRADE_BASE_URL 必須是沒有帳密、路徑、query 或 fragment 的 origin URL。");
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw errors.configuration("正式環境的 PAPERGRADE_BASE_URL 必須使用 HTTPS。");
  }
  return url;
}

export function assertAuthenticationConfiguration(): AuthenticationMode {
  const mode = configuredAuthenticationMode();
  if (mode === "demo") {
    if (process.env.NODE_ENV === "production" && process.env.PAPERGRADE_ALLOW_DEMO_AUTH !== "1") {
      throw errors.configuration("正式環境禁止 Demo 身分切換；請設定 OIDC，或對隔離展示站明確設定 PAPERGRADE_ALLOW_DEMO_AUTH=1。");
    }
    return mode;
  }
  if (configuredRepositoryAdapter() !== "postgres") {
    throw errors.configuration("OIDC 模式必須使用 PostgreSQL server-side session store。");
  }
  applicationBaseUrl();
  required("PAPERGRADE_OIDC_ISSUER");
  required("PAPERGRADE_OIDC_CLIENT_ID");
  required("PAPERGRADE_OIDC_CLIENT_SECRET");
  required("PAPERGRADE_SESSION_SECRET");
  return mode;
}

export function oidcRedirectUri(): string {
  return new URL("/api/auth/callback", applicationBaseUrl()).href;
}

export function oidcConfiguration(): Promise<oidc.Configuration> {
  assertAuthenticationConfiguration();
  if (!globalThis.__papergradeOidcConfiguration) {
    const issuer = new URL(required("PAPERGRADE_OIDC_ISSUER"));
    const clientId = required("PAPERGRADE_OIDC_CLIENT_ID");
    const clientSecret = required("PAPERGRADE_OIDC_CLIENT_SECRET");
    const method = process.env.PAPERGRADE_OIDC_CLIENT_AUTH ?? "client_secret_basic";
    const clientAuthentication = method === "client_secret_post"
      ? oidc.ClientSecretPost(clientSecret)
      : oidc.ClientSecretBasic(clientSecret);
    globalThis.__papergradeOidcConfiguration = oidc.discovery(
      issuer,
      clientId,
      {
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uris: [oidcRedirectUri()],
        response_types: ["code"],
      },
      clientAuthentication,
    );
  }
  return globalThis.__papergradeOidcConfiguration;
}

export function safeReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  try {
    const parsed = new URL(value, "https://papergrade.invalid");
    if (parsed.origin !== "https://papergrade.invalid") return "/";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

