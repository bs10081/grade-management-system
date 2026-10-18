#!/usr/bin/env python3
"""
PaperGrade token 演算法（Python 版）— 與 papergrade-demo/app.js 逐位元等價。

兩代格式共存，由長度判別（7 → legacy、11 → current）：

  legacy  ALPHABET='23456789ABCDEFGHJKMNPQRSTUVWXYZ'（31 符號，去除 0/O/1/I/L）
          TOKEN_BODY_LEN=6 → 7 字元（6 body + 1 位置加權檢查碼）
          TOKEN_STEP=2654435761（與 31^6 互質 → printOrder→token 為雙射）
          salt=FNV-1a(assessment_id) % 31^6
          mint_token(n)=encodeBody((salt + n*STEP % SPACE) % SPACE)+check_char(body)

  current CURRENT_ALPHABET='23456789ABCDEFGHJKLMNPQRSTUVWXYZ'（32 符號，含 L）
          CURRENT_BODY_LEN=10 → 11 字元（10 body + 1 廣義 Damm 檢查碼）
          由 secrets 隨機產生，不可從評量代碼推導。

為什麼要換：legacy 的 token 完全由印在每一張紙上的評量代碼決定（代碼 + 演算法
就在掃描頁與紙本上），掃過自己那張紙的學生可以算出全班每一張的 token，
包含未來才印的。token 是紙本登分的唯一憑證，所以新紙本一律走 current。
legacy 保留驗碼，已印好收回來的紙本（例 LA-W05 第 5 週學習單）必須掃得進。

JS 用 Math.imul 做 32-bit 乘法、>>> 0 轉 unsigned；Python 以 & 0xFFFFFFFF 等價。
QR payload 固定 'PGD:<token>'（spec §2.1：QR 內絕不含姓名/學號等 PII）。
"""
from __future__ import annotations

import secrets

ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
TOKEN_BODY_LEN = 6
TOKEN_SPACE = len(ALPHABET) ** TOKEN_BODY_LEN
TOKEN_STEP = 2654435761
MASK32 = 0xFFFFFFFF

CURRENT_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
CURRENT_BODY_LEN = 10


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


def _damm_multiply_by_x(value: int) -> int:
    """GF(2^5) 乘 x，不可約多項式 x^5 + x^2 + 1。"""
    return ((value << 1) & 0b11111) ^ (0b00101 if (value & 0b10000) else 0)


def damm_check_char(body: str) -> str:
    """current 格式的廣義 Damm 檢查碼（與 lib/domain/token.ts 逐位元等價）。"""
    interim = 0
    for ch in body:
        interim = _damm_multiply_by_x(interim ^ CURRENT_ALPHABET.index(ch))
    return CURRENT_ALPHABET[interim]


def token_format(token: str) -> str:
    """由長度判別格式：11 → 'current'，7 → 'legacy'。"""
    if len(token) == CURRENT_BODY_LEN + 1:
        return "current"
    if len(token) == TOKEN_BODY_LEN + 1:
        return "legacy"
    raise ValueError(f"不是合法的 token 長度：{len(token)}")


def mint_random_token(body_length: int = CURRENT_BODY_LEN) -> str:
    """current 格式：secrets 隨機 body + Damm 檢查碼。新紙本專用。"""
    body = "".join(CURRENT_ALPHABET[b % len(CURRENT_ALPHABET)] for b in secrets.token_bytes(body_length))
    return body + damm_check_char(body)


def mint_token(assessment_id: str, print_order: int) -> str:
    salt = hash_string(assessment_id) % TOKEN_SPACE
    value = (salt + (print_order * TOKEN_STEP) % TOKEN_SPACE) % TOKEN_SPACE
    body = encode_body(value)
    return body + check_char(body)


def human_code(token: str) -> str:
    """人眼可讀、方便手打：7 字元 → 'ABC-DEF-G'，11 字元 → 'ABC-DEF-GHI-JK'。"""
    if len(token) == CURRENT_BODY_LEN + 1:
        return f"{token[:3]}-{token[3:6]}-{token[6:9]}-{token[9:]}"
    return f"{token[:3]}-{token[3:6]}-{token[6]}"


def payload(token: str) -> str:
    return f"PGD:{token}"


def validate(raw: str) -> tuple[str, bool | None]:
    """對齊 app.js normalizeToken：回 (token, validCheck)。兩代都驗。"""
    t = (raw or "").strip().upper()
    if t.startswith("PGD:"):
        t = t[4:]
    t = "".join(c for c in t if c.isalnum())
    valid: bool | None = None
    if len(t) == TOKEN_BODY_LEN + 1:
        body = t[:TOKEN_BODY_LEN]
        valid = all(c in ALPHABET for c in body) and check_char(body) == t[-1]
    elif len(t) == CURRENT_BODY_LEN + 1:
        body = t[:CURRENT_BODY_LEN]
        valid = all(c in CURRENT_ALPHABET for c in body) and damm_check_char(body) == t[-1]
    return t, valid
