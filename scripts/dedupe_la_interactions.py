#!/usr/bin/env python3
"""一次性修復：線代 daily_interactions 因 import_la_roster 舊版非 idempotent 而重複灌入。

規則：只保留「最早 created_at 那一批」，刪除之後批次中 note 帶 import_la_roster 的列。
交易＋audit_log；預設 dry-run，--commit 才寫入。只動 class_id=2、source=import_la_roster。
"""
import sqlite3, sys
from pathlib import Path

DB = Path(__file__).resolve().parent.parent / "data" / "grades.db"
CLASS_ID = 2
commit = "--commit" in sys.argv

db = sqlite3.connect(DB)
db.isolation_level = None
cur = db.cursor()
cur.execute("BEGIN IMMEDIATE")
try:
    first = cur.execute(
        "select min(created_at) from daily_interactions "
        "where class_id=? and note like '%｜import_la_roster'", (CLASS_ID,)
    ).fetchone()[0]
    dups = cur.execute(
        "select id, student_id, date from daily_interactions "
        "where class_id=? and note like '%｜import_la_roster' and created_at > ?",
        (CLASS_ID, first),
    ).fetchall()
    print(f"保留批次 created_at={first}；待刪重複 {len(dups)} 筆")
    for rid, sid, d in dups:
        cur.execute("delete from daily_interactions where id=?", (rid,))
        cur.execute(
            "INSERT INTO audit_log (table_name, record_id, action, changed_by, note) "
            "VALUES ('daily_interactions', ?, 'DELETE', 1, ?)",
            (rid, f"dedupe_la_interactions: 重複灌入 student_pk={sid} {d}"),
        )
    left = cur.execute("select count(*) from daily_interactions where class_id=?", (CLASS_ID,)).fetchone()[0]
    print(f"剩餘 {left} 筆（預期 12）")
    ok = integrity = cur.execute("pragma integrity_check").fetchone()[0]
    assert left == 12 and ok == "ok", (left, ok)
    if commit:
        cur.execute("COMMIT"); print("✓ COMMIT")
    else:
        cur.execute("ROLLBACK"); print("（dry-run：已 ROLLBACK）")
except Exception:
    cur.execute("ROLLBACK"); raise
