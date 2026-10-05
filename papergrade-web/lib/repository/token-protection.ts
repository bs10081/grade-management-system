import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { errors } from "@/lib/domain/errors";

export interface TokenProtectionKeys {
  encryptionKey: Buffer;
  lookupKey: Buffer;
}

export interface ProtectedToken {
  lookupHash: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  hint: string;
}

function decodeKey(value: string | undefined, name: string): Buffer {
  if (!value) throw errors.configuration(`${name} 尚未設定。`);
  const encoding = /^[0-9a-f]{64}$/i.test(value) ? "hex" : "base64";
  const key = Buffer.from(value, encoding);
  if (key.length !== 32) throw errors.configuration(`${name} 必須是 32-byte base64 或 64 字元 hex。`);
  return key;
}

export function tokenProtectionKeysFromEnv(): TokenProtectionKeys {
  return {
    encryptionKey: decodeKey(process.env.PAPERGRADE_TOKEN_ENCRYPTION_KEY, "PAPERGRADE_TOKEN_ENCRYPTION_KEY"),
    lookupKey: decodeKey(process.env.PAPERGRADE_TOKEN_LOOKUP_KEY, "PAPERGRADE_TOKEN_LOOKUP_KEY"),
  };
}

export function tokenLookupHash(token: string, keys: TokenProtectionKeys): string {
  return createHmac("sha256", keys.lookupKey).update(token).digest("hex");
}

export function protectToken(token: string, keys: TokenProtectionKeys): ProtectedToken {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.encryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return {
    lookupHash: tokenLookupHash(token, keys),
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    hint: token.slice(-4),
  };
}

export function unprotectToken(
  value: Pick<ProtectedToken, "ciphertext" | "iv" | "authTag">,
  keys: TokenProtectionKeys,
): string {
  try {
    const decipher = createDecipheriv("aes-256-gcm", keys.encryptionKey, Buffer.from(value.iv, "base64"));
    decipher.setAuthTag(Buffer.from(value.authTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(value.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw errors.configuration("無法解密 paper token；請確認 token encryption key 與資料庫版本。", {
      reason: "TOKEN_DECRYPTION_FAILED",
    });
  }
}

