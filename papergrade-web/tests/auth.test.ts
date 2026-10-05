import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configuredAuthenticationMode, safeReturnPath } from "@/lib/auth/config";
import { openOidcFlow, sealOidcFlow } from "@/lib/auth/flow-cookie";
import {
  createApplicationSession,
  findApplicationSession,
  revokeApplicationSession,
} from "@/lib/auth/session-store";

const secret = Buffer.alloc(32, 42).toString("base64");

describe("OIDC flow protection", () => {
  it("round-trips an encrypted short-lived PKCE flow and rejects tampering", () => {
    const flow = {
      state: "state-value", nonce: "nonce-value", codeVerifier: "verifier-value",
      returnTo: "/student?course=1", createdAt: Date.now(),
    };
    const sealed = sealOidcFlow(flow, secret);
    expect(sealed).not.toContain(flow.codeVerifier);
    expect(openOidcFlow(sealed, secret)).toEqual(flow);
    const tampered = `${sealed.slice(0, -1)}${sealed.endsWith("A") ? "B" : "A"}`;
    expect(() => openOidcFlow(tampered, secret)).toThrowError(expect.objectContaining({ code: "UNAUTHENTICATED" }));
  });

  it("rejects expired flow state and unsafe return URLs", () => {
    const expired = sealOidcFlow({
      state: "s", nonce: "n", codeVerifier: "v", returnTo: "/", createdAt: Date.now() - 6 * 60_000,
    }, secret);
    expect(() => openOidcFlow(expired, secret)).toThrow();
    expect(safeReturnPath("/teacher?tab=risk")).toBe("/teacher?tab=risk");
    for (const unsafe of ["https://evil.example/", "//evil.example/", "/\\evil", "javascript:alert(1)"]) {
      expect(safeReturnPath(unsafe)).toBe("/");
    }
  });
});

describe("server-side application sessions", () => {
  beforeEach(() => {
    process.env.PAPERGRADE_REPOSITORY = "memory";
    process.env.PAPERGRADE_SESSION_SECRET = secret;
    delete process.env.PAPERGRADE_OIDC_ISSUER;
  });

  afterEach(() => {
    delete process.env.PAPERGRADE_REPOSITORY;
    delete process.env.PAPERGRADE_SESSION_SECRET;
    delete process.env.PAPERGRADE_OIDC_ISSUER;
    delete process.env.PAPERGRADE_AUTH_MODE;
  });

  it("stores only an opaque session handle and supports revocation", async () => {
    const created = await createApplicationSession("user-amy");
    expect(created.token).not.toContain("user-amy");
    await expect(findApplicationSession(created.token)).resolves.toMatchObject({ userId: "user-amy" });
    await revokeApplicationSession(created.token);
    await expect(findApplicationSession(created.token)).resolves.toBeUndefined();
  });

  it("defaults to demo only when no OIDC issuer is configured", () => {
    expect(configuredAuthenticationMode()).toBe("demo");
    process.env.PAPERGRADE_OIDC_ISSUER = "https://login.example.edu/";
    delete process.env.PAPERGRADE_AUTH_MODE;
    expect(configuredAuthenticationMode()).toBe("oidc");
  });
});
