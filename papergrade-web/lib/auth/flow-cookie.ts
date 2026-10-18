import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { errors } from "@/lib/domain/errors";

export interface OidcFlowState {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  createdAt: number;
}

function secretKey(secret = process.env.PAPERGRADE_SESSION_SECRET): Buffer {
  if (!secret) throw errors.configuration("PAPERGRADE_SESSION_SECRET 尚未設定。");
  const decoded = /^[0-9a-f]{64}$/i.test(secret) ? Buffer.from(secret, "hex") : Buffer.from(secret, "base64");
  if (decoded.length < 32) throw errors.configuration("PAPERGRADE_SESSION_SECRET 至少需要 32 bytes。");
  return createHmac("sha256", decoded).update("papergrade-oidc-flow-v1").digest();
}

export function sealOidcFlow(flow: OidcFlowState, secret?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(flow), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function openOidcFlow(value: string | undefined, secret?: string): OidcFlowState {
  if (!value) throw errors.unauthenticated();
  try {
    const [iv, authTag, ciphertext, extra] = value.split(".");
    if (!iv || !authTag || !ciphertext || extra) throw new Error("malformed");
    const decipher = createDecipheriv("aes-256-gcm", secretKey(secret), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(authTag, "base64url"));
    const payload = Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final(),
    ]).toString("utf8");
    const flow = JSON.parse(payload) as OidcFlowState;
    if (!flow.state || !flow.nonce || !flow.codeVerifier || !flow.returnTo || !Number.isFinite(flow.createdAt)) {
      throw new Error("invalid payload");
    }
    if (Date.now() - flow.createdAt > 5 * 60_000 || flow.createdAt > Date.now() + 30_000) {
      throw new Error("expired");
    }
    return flow;
  } catch {
    throw errors.unauthenticated();
  }
}

