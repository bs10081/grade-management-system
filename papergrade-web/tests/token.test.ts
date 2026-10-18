import { describe, expect, it } from "vitest";
import { assertValidToken, generateOpaqueToken, normalizeScannedToken, parseScoreCode, tokenFromBody } from "@/lib/domain/token";

describe("opaque paper token", () => {
  it("contains no student data and validates its check digit", () => {
    const token = generateOpaqueToken();
    expect(token).toHaveLength(11);
    expect(token).toMatch(/^[23456789A-HJ-NP-Z]+$/);
    expect(assertValidToken(token)).toBe(token);
  });

  it("rejects a one-character mutation", () => {
    const token = tokenFromBody("7K9M3QW2XA");
    const mutated = `8${token.slice(1)}`;
    expect(() => assertValidToken(mutated)).toThrowError(/檢查碼/);
  });

  it("rejects every single-character substitution", () => {
    const token = tokenFromBody("7K9M3QW2XA");
    const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

    for (let index = 0; index < token.length; index += 1) {
      for (const replacement of alphabet) {
        if (replacement === token[index]) continue;
        const mutated = `${token.slice(0, index)}${replacement}${token.slice(index + 1)}`;
        expect(() => assertValidToken(mutated)).toThrow();
      }
    }
  });

  it("rejects every adjacent transposition of different characters", () => {
    const token = tokenFromBody("7K9M3QW2XA");

    for (let index = 0; index < token.length - 1; index += 1) {
      if (token[index] === token[index + 1]) continue;
      const transposed = `${token.slice(0, index)}${token[index + 1]}${token[index]}${token.slice(index + 2)}`;
      expect(() => assertValidToken(transposed)).toThrow();
    }
  });

  it("accepts a full QR URL and extracts only the token", () => {
    const token = tokenFromBody("M4R8YC6TQP");
    expect(normalizeScannedToken(`https://papergrade.local/p/${token}`)).toBe(token);
  });

  it("accepts legacy 7-char tokens (positional-weight check, 31-symbol alphabet)", () => {
    const legacy = ["9R9JDGW", "9FHGDH2", "96SEDJ6", "8W2CDKB", "UGAHEZ7"];
    for (const token of legacy) {
      expect(assertValidToken(token)).toBe(token);
    }
  });

  it("accepts dashed human-readable forms of both generations", () => {
    expect(assertValidToken("9R9-JDG-W")).toBe("9R9JDGW");
    expect(assertValidToken("Q5X-9CV-2JRLW")).toBe("Q5X9CV2JRLW");
  });

  it("rejects legacy tokens with a mutated check character", () => {
    expect(() => assertValidToken("9R9JDGX")).toThrow();
    expect(() => assertValidToken("9R9JDGV")).toThrow();
  });

  it("rejects lengths that match neither generation", () => {
    for (const bad of ["ABCDEFG", "9R9JD", "9R9JDGWX", "Q5X9CV2JRL"]) {
      expect(() => assertValidToken(bad)).toThrow();
    }
  });

  it("rejects a 7-char token containing L (not in legacy alphabet)", () => {
    // L is in the current 32-symbol alphabet but excluded from legacy 31.
    // A 7-char token with L is not a valid legacy token.
    expect(() => assertValidToken("9R9JDGW".slice(0, 6) + "L")).toThrow();
  });

  it("accepts PGD: payload prefix", () => {
    expect(assertValidToken("PGD:9R9JDGW")).toBe("9R9JDGW");
    expect(assertValidToken("PGD:Q5X9CV2JRLW")).toBe("Q5X9CV2JRLW");
  });
});

describe("score barcode", () => {
  it("parses keyboard-wedge Code128 payloads", () => {
    expect(parseScoreCode("PGSCORE:8\n")).toBe(8);
    expect(() => parseScoreCode("SCORE=8")).toThrowError(/成績條碼/);
  });
});
