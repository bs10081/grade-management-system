#!/usr/bin/env python3
"""從官方「成績記載表」xlsx 產這週版本（學校官方格式，保留合併儲存格/樣式/分頁）。

用法: python3 make_official_rollcall.py <日期 YYYY-MM-DD>
來源: 老師成績表_20260923.xlsx（＝余老師 e-mail 官方「成績記載表」原檔，含所有學習單成績）
寫出: 點名單_線代130028_官方格式_<YYYYMMDD>.xlsx
"""
import datetime
import re
import sys

import openpyxl
from openpyxl.utils import column_index_from_string

BASE = "/Users/bs10081/Documents/線性代數_1151"
SRC = f"{BASE}/老師成績表_20260923.xlsx"
MD = f"{BASE}/修課名單與加分記錄.md"


def read_bonus(md_path: str) -> dict[str, int]:
    """讀 md「加分記錄」表，回傳 {學號: 累計次數}。"""
    bonus: dict[str, int] = {}
    in_sec = False
    for line in open(md_path, encoding="utf-8"):
        if line.startswith("## 加分記錄"):
            in_sec = True
            continue
        if in_sec and line.startswith("## "):
            break
        m = re.match(
            r"\|\s*\d{4}-\d{2}-\d{2}\s*\|[^|]*\|\s*(\d{9})\s*\|\s*\+?(\d+)\s*\|",
            line,
        )
        if m:
            bonus[m.group(1)] = bonus.get(m.group(1), 0) + int(m.group(2))
    return bonus


date_str = sys.argv[1] if len(sys.argv) > 1 else "2026-10-12"
d = datetime.date.fromisoformat(date_str)
roc = f"115/{d.month}/{d.day}"   # 學期固定 115/1

bonus = read_bonus(MD)

wb = openpyxl.load_workbook(SRC)
ws = wb.active
assert ws is not None, "找不到 sheet"

# --- 列印日期（A3）---
a3 = ws["A3"].value or ""
a3 = re.sub(r"列印日期:.*?小計:", f"列印日期:{roc}\n小計:", a3, flags=re.S)
ws["A3"] = a3

# --- 累計加分 → Z 欄備註（保留原備註，用「；」分隔）---
z_col = column_index_from_string("Z")
b_col = column_index_from_string("B")
n_bonus = 0
for r in range(11, ws.max_row + 1):
    sid = str(ws.cell(r, b_col).value or "").strip()
    if not re.match(r"^\d{9}$", sid) or sid not in bonus:
        continue
    old = (ws.cell(r, z_col).value or "").strip()
    note = f"累計加分 +{bonus[sid]}"
    ws.cell(r, z_col).value = f"{old}；{note}" if old else note
    n_bonus += 1

# --- 表頭學習單欄（第 8 列 E..U）：照官方現狀（9/7、9/14、9/21 已命名，其餘「月 日」）---
# 官方表已填到 9/21（E/F/G）。H..U 為之後學習單，老師未寄新版 → 維持空白「月 日」。

# --- 學生成績（11.. max_row，E..U 欄）照老師官方表原值，不改動 ---

out = f"{BASE}/點名單_線代130028_官方格式_{date_str.replace('-', '')}.xlsx"
wb.save(out)

# --- 回報 ---
print("written:", out)
print("A3 列印日期:", repr(ws["A3"].value))
sids = [ws.cell(r, 2).value for r in range(11, ws.max_row + 1)]
sids = [str(s) for s in sids if s and re.match(r"^\d{9}$", str(s))]
print("學生數:", len(sids))
hdr = {c: (ws.cell(8, column_index_from_string(c)).value or "")
       for c in "EFGHIJKL"}
print("表頭 E..L:", hdr)
filled = {}
for c in "EFGHIJKLMNOPQRSTUV":
    n = sum(1 for r in range(11, ws.max_row + 1)
            if ws.cell(r, column_index_from_string(c)).value not in (None, ""))
    if n:
        filled[c] = n
print("各欄已填分數:", filled)
print(f"累計加分寫入備註 {n_bonus} 人:")
for sid, n in sorted(bonus.items(), key=lambda kv: -kv[1]):
    print(f"  {sid} +{n}")
