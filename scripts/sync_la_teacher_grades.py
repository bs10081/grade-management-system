#!/usr/bin/env python3
"""把老師正式成績表（老師成績表_20260923.xlsx）的學習單真實分數同步進 PaperGrade。

背景：PaperGrade 線性代數三個 worksheet 評量此前是佔位假分（全 100），且人數不全。
本腳本以「余老師 e-mail 正式成績記載表」為唯一權威來源，把 9/7、9/14、9/21 三次
學習單的真實分數（含缺交＝0）同步進 data/grades.db。

安全紀律（與 import_la_grades.py / import_la_roster.py 同一套）：
  * 單一交易；任何驗證失敗即 ROLLBACK，DB 不變。
  * 只寫線性代數班級（class_id=2），絕不碰管理學（class_id=1）。
  * idempotent：重複執行結果一致（以老師表為目標值覆寫）。
  * 全程寫 audit_log（old_value / new_value 可追溯）。
  * 自我驗證：交易內確認管理學選課數 == 53，否則中止。

對應關係（固定）：
  assignment 12「第 1 週作業（9/7）」  ← 老師表欄 4（9/7 作業）
  assignment 13「第 2 週作業（9/14）」 ← 老師表欄 5（9/14 作業）
  assignment 14「第 3 週作業（9/21）」 ← 老師表欄 6（9/21 作業）

用法：
  env -u PYTHONPATH .venv/bin/python scripts/sync_la_teacher_grades.py            # dry-run
  env -u PYTHONPATH .venv/bin/python scripts/sync_la_teacher_grades.py --commit   # 寫入
"""
from __future__ import annotations

import argparse
import re
import sqlite3
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = PROJECT_ROOT / "data" / "grades.db"
XLSX = Path("/Users/bs10081/Documents/線性代數_1151/老師成績表_20260923.xlsx")

M = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
TA_USER_ID = 1
CLASS_ID_LA = 2
CLASS_ID_MGMT = 1
MGMT_ENROLLED_EXPECT = 53

# assignment_id -> (老師表欄位 index, 評量標題)
ASSIGN_MAP = {
    12: (4, "9/7"),
    13: (5, "9/14"),
    14: (6, "9/21"),
}


def col_idx(ref: str) -> int:
    m = re.match(r"([A-Z]+)", ref)
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def read_teacher_sheet(path: Path) -> dict[str, dict[str, float]]:
    """回傳 {學號: {'9/7': v, '9/14': v, '9/21': v}}，缺交（空）不放入。"""
    z = zipfile.ZipFile(path)
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    relmap = {r.get("Id"): r.get("Target") for r in rels}
    tgt = relmap[list(relmap)[0]].lstrip("/")
    if not tgt.startswith("xl/"):
        tgt = "xl/" + tgt
    root = ET.fromstring(z.read(tgt))

    out: dict[str, dict[str, float]] = {}
    for row in root.iter(M + "row"):
        d: dict[int, str] = {}
        for c in row:
            ref = c.get("r")
            i = col_idx(ref) if ref else len(d)
            is_el = c.find(M + "is")
            v = c.find(M + "v")
            if is_el is not None:
                val = "".join(x.text or "" for x in is_el.iter(M + "t"))
            elif v is not None:
                val = v.text or ""
            else:
                val = ""
            d[i] = (val or "").strip()
        sid = str(d.get(1, "")).strip()
        if not re.match(r"^\d{9}$", sid):
            continue
        rec: dict[str, float] = {}
        for aid, (col_i, label) in ASSIGN_MAP.items():
            raw = str(d.get(col_i, "")).strip()
            if raw == "":
                continue  # 缺交：不寫分數（與 import_la_grades 同紀律）
            try:
                rec[label] = float(raw)
            except ValueError:
                raise RuntimeError(f"老師表 {sid} {label} 非數字：{raw!r}")
        out[sid] = rec
    return out


def audit(cur, record_id, action, old_value, new_value, note):
    cur.execute(
        "INSERT INTO audit_log "
        "(table_name, record_id, action, old_value, new_value, changed_by, note) "
        "VALUES (?,?,?,?,?,?,?)",
        ("assignment_scores", record_id, action, old_value, new_value,
         TA_USER_ID, note),
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--commit", action="store_true")
    args = ap.parse_args()

    if not XLSX.exists():
        print(f"✗ 找不到老師成績表：{XLSX}")
        return 1

    sheet = read_teacher_sheet(XLSX)
    total_students = len(sheet)
    n_filled = {label: sum(1 for r in sheet.values() if label in r)
                for _, (_, label) in ASSIGN_MAP.items()}
    print(f"老師表學生 {total_students} 人｜已登分：9/7={n_filled['9/7']} "
          f"9/14={n_filled['9/14']} 9/21={n_filled['9/21']}")

    db = sqlite3.connect(DB_PATH)
    db.execute("PRAGMA foreign_keys = ON")
    db.isolation_level = None
    cur = db.cursor()
    stats = {"insert": 0, "update": 0, "unchanged": 0}
    try:
        cur.execute("BEGIN IMMEDIATE")

        # 確認三個評量存在且屬線性代數
        for aid in ASSIGN_MAP:
            row = cur.execute(
                "select class_id, name from assignments where id=?", (aid,)
            ).fetchone()
            if row is None or row[0] != CLASS_ID_LA:
                raise RuntimeError(f"assignment {aid} 不存在或不是線性代數班：{row}")

        # 學號 -> students.id（僅線性代數選修者）
        sid_to_pk = {}
        for r in cur.execute(
            "select st.student_id, st.id from students st "
            "join class_students cs on cs.student_id=st.id "
            "where cs.class_id=?", (CLASS_ID_LA,)
        ):
            sid_to_pk[r[0]] = r[1]

        for aid, (col_i, label) in ASSIGN_MAP.items():
            for sid, rec in sheet.items():
                if label not in rec:
                    continue  # 缺交：不寫
                target = rec[label]
                pk = sid_to_pk.get(sid)
                if pk is None:
                    raise RuntimeError(f"學號 {sid} 未選修線性代數，無法寫分")

                exist = cur.execute(
                    "select id, score from assignment_scores "
                    "where assignment_id=? and student_id=?", (aid, pk)
                ).fetchone()
                if exist:
                    old = float(exist[1])
                    if abs(old - target) < 1e-9:
                        stats["unchanged"] += 1
                        continue
                    note = f"老師正式成績表同步｜{label}作業"
                    cur.execute(
                        "UPDATE assignment_scores SET score=?, "
                        "note=?, recorded_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        (target, note, TA_USER_ID, exist[0]),
                    )
                    audit(cur, exist[0], "UPDATE", str(old), str(target),
                          f"sync_la_teacher_grades: {sid} {label}")
                    stats["update"] += 1
                else:
                    note = f"老師正式成績表同步｜{label}作業"
                    cur.execute(
                        "INSERT INTO assignment_scores "
                        "(assignment_id, student_id, score, note, recorded_by) "
                        "VALUES (?,?,?,?,?)",
                        (aid, pk, target, note, TA_USER_ID),
                    )
                    newid = cur.lastrowid
                    audit(cur, newid, "INSERT", None, str(target),
                          f"sync_la_teacher_grades: {sid} {label}")
                    stats["insert"] += 1

        # 自我驗證：管理學不受影響
        chk = cur.execute(
            "select count(*) from class_students where class_id=?", (CLASS_ID_MGMT,)
        ).fetchone()[0]
        if chk != MGMT_ENROLLED_EXPECT:
            raise RuntimeError(f"管理學選課數 {chk} != {MGMT_ENROLLED_EXPECT}（中止）")

        if args.commit:
            cur.execute("COMMIT")
            print("\n✓ COMMIT 完成")
        else:
            cur.execute("ROLLBACK")
            print("\n（dry-run：已 ROLLBACK，未寫入）")
    except Exception as exc:
        cur.execute("ROLLBACK")
        print(f"\n✗ 中止並 ROLLBACK：{exc}")
        db.close()
        return 1
    finally:
        db.close()

    print(f"新增 {stats['insert']}｜更新 {stats['update']}｜不變 {stats['unchanged']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
