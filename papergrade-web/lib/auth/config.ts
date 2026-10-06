import * as oidc from "openid-client";
import type { NextRequest } from "next/server";
import { errors } from "@/lib/domain/errors";
import { configuredRepositoryAdapter } from "@/lib/repository/provider";

export type AuthenticationMode = "demo" | "oidc" | "local";

declare global {
  var __papergradeOidcConfiguration: Promise<oidc.Configuration> | undefined;
}

export function configuredAuthenticationMode(): AuthenticationMode {
  const value = process.env.PAPERGRADE_AUTH_MODE?.trim().toLowerCase();
  if (!value) return process.env.PAPERGRADE_OIDC_ISSUER ? "oidc" : "demo";
  if (value !== "demo" && value !== "oidc" && value !== "local") {
    throw errors.configuration("PAPERGRADE_AUTH_MODE 只能是 demo、oidc 或 local。");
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
  // 正式環境一律 HTTPS；只有本機 loopback（容器在筆記型電腦上跑）允許 http，
  // 否則連自己部署的 smoke test 都過不了。
  const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:" && !loopback) {
    throw errors.configuration("正式環境的 PAPERGRADE_BASE_URL 必須使用 HTTPS。");
  }
  return url;
}

/**
 * 多入口部署（Tailscale IP、MagicDNS 名稱、LAN IP、學校 domain）都要能工作，
 * 所以站內導向一律以「這次請求的 origin」為基準，而不是寫死的 `PAPERGRADE_BASE_URL`。
 * `Host` 是客戶端可控輸入，因此一定要過白名單：沒有白名單的 request-derived
 * origin 就是 host-header／cache-poisoning 與連結注入的攻擊面。
 */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

export function normalizeHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, "");
}

function allowedHostEntries(): string[] {
  const raw = process.env.PAPERGRADE_ALLOWED_HOSTS ?? "";
  const configured = raw.split(",").map(normalizeHost).filter((item) => item.length > 0);
  return [...LOOPBACK_HOSTS, ...configured];
}

/** 白名單項目寫 `host` 時忽略 port；寫 `host:port` 時必須精確相符。 */
export function isHostAllowed(hostHeader: string): boolean {
  const header = normalizeHost(hostHeader);
  const entries = allowedHostEntries();
  const hostname = header.startsWith("[") ? header.slice(1, header.indexOf("]")) : header.split(":")[0];
  return entries.includes(header) || entries.includes(hostname);
}

export function requestOrigin(request: NextRequest): URL {
  const trustProxy = process.env.PAPERGRADE_TRUST_PROXY === "1";
  const hostHeader = normalizeHost(
    (trustProxy ? request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() : undefined)
      ?? request.headers.get("host")
      ?? request.nextUrl.host,
  );
  if (!hostHeader) throw errors.invalidHost("");
  if (!isHostAllowed(hostHeader)) throw errors.invalidHost(hostHeader);
  const forwardedProto = trustProxy ? request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() : undefined;
  const protocol = forwardedProto === "https" || forwardedProto === "http" ? `${forwardedProto}:` : request.nextUrl.protocol;
  return new URL(`${protocol}//${hostHeader}`);
}

/** Cookie 的 `Secure` 跟著這次請求的協定走：https 入口加密、http（Tailscale）可用。 */
export function cookieSecure(origin: URL): boolean {
  return origin.protocol === "https:";
}

export function assertAuthenticationConfiguration(): AuthenticationMode {
  const mode = configuredAuthenticationMode();
  if (mode === "demo") {
    if (process.env.NODE_ENV === "production" && process.env.PAPERGRADE_ALLOW_DEMO_AUTH !== "1") {
      throw errors.configuration("正式環境禁止 Demo 身分切換；請設定 OIDC，或對隔離展示站明確設定 PAPERGRADE_ALLOW_DEMO_AUTH=1。");
    }
    return mode;
  }
  if (mode === "local") {
    if (configuredRepositoryAdapter() !== "postgres") {
      throw errors.configuration("帳號密碼登入模式必須使用 PostgreSQL 憑證與 server-side session store。");
    }
    // local 模式不需要 PAPERGRADE_BASE_URL：導向與 cookie 都由請求決定。
    required("PAPERGRADE_SESSION_SECRET");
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

