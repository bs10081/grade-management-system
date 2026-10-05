#!/usr/bin/env python3
"""
PaperGrade token 演算法（Python 版）— 與 papergrade-demo/app.js 逐位元等價。

對應 app.js §3 Tokens：
  ALPHABET      = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'   (31 符號，去除 0/O/1/I/L)
  TOKEN_BODY_LEN= 6  → token 共 7 字元（6 body + 1 check）
  TOKEN_STEP    = 2654435761（與 31^6 互質 → printOrder→token 為雙射）
  salt          = FNV-1a(assessment_id) % 31^6
  mintToken(n)  = encodeBody((salt + n*STEP % SPACE) % SPACE) + checkChar(body)

JS 用 Math.imul 做 32-bit 乘法、>>> 0 轉 unsigned；Python 以 & 0xFFFFFFFF 等價。
QR payload 固定 'PGD:<token>'（spec §2.1：QR 內絕不含姓名/學號等 PII）。
"""
from __future__ import annotations

ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
TOKEN_BODY_LEN = 6
TOKEN_SPACE = len(ALPHABET) ** TOKEN_BODY_LEN
TOKEN_STEP = 2654435761
MASK32 = 0xFFFFFFFF


def hash_string(s: str) -> int:
    """FNV-1a，對齊 app.js hashString（h>>>0）。"""
    h = 0x811C9DC5
    for ch in s:
        h ^= ord(ch)
        h = (h * 0x01000193) & MASK32
    return h


def encode_body(value: int) -> str:
    out = ""
    for _ in range(TOKEN_BODY_LEN):
        out = ALPHABET[value % len(ALPHABET)] + out
        value //= len(ALPHABET)
    return out


def check_char(body: str) -> str:
    """位置加權檢查碼：抓單字元打錯與多數相鄰對調（spec §8.2）。"""
    total = 0
    for i, ch in enumerate(body):
        total = (total + ALPHABET.index(ch) * (i + 1)) % len(ALPHABET)
    return ALPHABET[total]


def mint_token(assessment_id: str, print_order: int) -> str:
    salt = hash_string(assessment_id) % TOKEN_SPACE
    value = (salt + (print_order * TOKEN_STEP) % TOKEN_SPACE) % TOKEN_SPACE
    body = encode_body(value)
    return body + check_char(body)


def human_code(token: str) -> str:
    """7 字元 → 'ABC-DEF-G'（人眼可讀、方便手打）。"""
    return f"{token[:3]}-{token[3:6]}-{token[6]}"


def payload(token: str) -> str:
    return f"PGD:{token}"


def validate(raw: str) -> tuple[str, bool | None]:
    """對齊 app.js normalizeToken：回 (token, validCheck)。"""
    t = (raw or "").strip().upper()
    if t.startswith("PGD:"):
        t = t[4:]
    t = "".join(c for c in t if c.isalnum())
    valid: bool | None = None
    if len(t) == TOKEN_BODY_LEN + 1:
        valid = check_char(t[:TOKEN_BODY_LEN]) == t[-1]
    return t, valid
