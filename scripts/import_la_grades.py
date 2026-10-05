#!/usr/bin/env python3
"""
把 PaperGrade 掃描器匯出的成績 CSV 匯回 data/grades.db（線性代數）。

閉環的最後一段：
  產生學習單 → 課堂掃描登分（demo 掃描器）→ 匯出 grades CSV → 本腳本入庫

安全設計（與 import_la_roster.py 同一套紀律）：
  * 單一交易；任何驗證失敗即 ROLLBACK，DB 不變。
  * 只寫線性代數班級，絕不碰管理學。
  * 需要對應的 session 檔做憑據：CSV 的 assessment_code 與每個 token
    都要能在 session 裡找到，且學號對得上 → 防止竄改／張冠李戴。
  * idempotent：同一筆（評量, 學生）重複匯入不會重複加分。
  * 全程寫 audit_log。

CSV 欄位（demo exportGradesCsv 的原格式）：
  student_no, student_name, assessment_code, token, score, max_score,
  status, note, graded_at
score 空字串 = 未登分 → 略過（不寫 0 分，避免把「還沒掃」當成「交白卷」）。

用法：
  .venv/bin/python scripts/import_la_grades.py \
      --csv papergrade-grades_20261005.csv \
      --session papergrade-session_20261005.json [--commit]
"""
from __future__ import annotations

import argparse
import csv
import json
import sqlite3
import sys
from datetime import date, datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))
import papergrade_tokens as pt  # noqa: E402

DB_PATH = PROJECT_ROOT / "data" / "grades.db"
COURSE_NAME = "線性代數"
COURSE_YEAR, COURSE_SEMESTER = 2026, 1
TA_USER_ID = 1


def audit(cur, table: str, record_id: int, action: str, note: str) -> None:
    cur.execute(
        "INSERT INTO audit_log (table_name, record_id, action, changed_by, note) "
        "VALUES (?,?,?,?,?)",
        (table, record_id, action, TA_USER_ID, note),
    )


def new_id(cur) -> int:
    rid = cur.lastrowid
    if rid is None:
        raise RuntimeError("INSERT 未取得 lastrowid")
    return int(rid)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--session", required=True)
    ap.add_argument("--commit", action="store_true")
    args = ap.parse_args()

    sess = json.loads(Path(args.session).read_text(encoding="utf-8"))
    if sess.get("schemaVersion") != "papergrade-session-v1":
        print("✗ session 檔不是 papergrade-session-v1")
        return 1

    a = sess["assessment"]
    code = a["code"]
    max_score = float(a["maxScore"])
    lesson_date = a.get("lessonDate") or ""

    # session 憑據：token → 學號/姓名
    token_map = {t.upper(): (sess["roster"][i]["studentNo"], sess["roster"][i]["name"])
                 for i, t in enumerate(sess["tokens"])}

    rows = list(csv.DictReader(Path(args.csv).open(encoding="utf-8-sig")))
    if not rows:
        print("✗ CSV 沒有資料列")
        return 1

    scored = [r for r in rows if (r.get("score") or "").strip() != ""]
    print(f"CSV {len(rows)} 列，其中已登分 {len(scored)} 筆｜評量 {code} 滿分 {max_score}")

    db = sqlite3.connect(DB_PATH)
    db.execute("PRAGMA foreign_keys = ON")
    db.isolation_level = None
    cur = db.cursor()
    stats = {"scores": 0, "skipped": 0, "updated": 0}
    try:
        cur.execute("BEGIN IMMEDIATE")

        cls = cur.execute(
            "select id from classes where name=? and year=? and semester=?",
            (COURSE_NAME, COURSE_YEAR, COURSE_SEMESTER),
        ).fetchone()
        if cls is None:
            raise RuntimeError(f"DB 沒有 {COURSE_NAME} 班級，請先跑 import_la_roster.py")
        class_id = cls[0]

        # 評量 → assignment（worksheet 類）
        title = f"{code} {a['title']}".strip()
        row = cur.execute(
            "select id from assignments where class_id=? and name=?", (class_id, title),
        ).fetchone()
        if row:
            assign_id = row[0]
            print(f"評量已存在 assignment_id={assign_id}（沿用）")
        else:
            cur.execute(
                "INSERT INTO assignments (class_id, name, max_score, weight, due_date, "
                "category, lesson_date, description) VALUES (?,?,?,?,?,?,?,?)",
                (class_id, title, max_score, 1.0, lesson_date or None, "worksheet",
                 lesson_date or None, f"PaperGrade 掃描登分｜session={a['id']}"),
            )
            assign_id = new_id(cur)
            audit(cur, "assignments", assign_id, "INSERT",
                  f"import_la_grades: {title} 滿分{max_score}")
            print(f"建立評量 assignment_id={assign_id}「{title}」")

        for r in rows:
            raw_score = (r.get("score") or "").strip()
            sid = (r.get("student_no") or "").strip()
            tok = (r.get("token") or "").strip().upper()

            if raw_score == "":
                stats["skipped"] += 1
                continue

            # ---- 憑據驗證 ----
            if (r.get("assessment_code") or "").strip() != code:
                raise RuntimeError(
                    f"CSV 評量代碼 {r.get('assessment_code')} != session {code}")
            if tok not in token_map:
                raise RuntimeError(f"token {tok} 不在 session 憑據內（疑似竄改）")
            expect_sid, expect_name = token_map[tok]
            if sid != expect_sid:
                raise RuntimeError(
                    f"token {tok} 綁定學號 {expect_sid}，CSV 卻是 {sid}（張冠李戴）")
            if (r.get("student_name") or "").strip() != expect_name:
                raise RuntimeError(
                    f"{sid} 姓名不符：session='{expect_name}' "
                    f"CSV='{r.get('student_name')}'")

            t, valid = pt.validate(tok)
            if valid is False:
                raise RuntimeError(f"token {tok} 檢查碼不符")

            try:
                score = float(raw_score)
            except ValueError:
                raise RuntimeError(f"{sid} 分數不是數字：{raw_score!r}")
            if score < 0 or score > max_score:
                raise RuntimeError(f"{sid} 分數 {score} 超出 0–{max_score}")

            stu = cur.execute(
                "select id from students where student_id=?", (sid,)).fetchone()
            if stu is None:
                raise RuntimeError(f"學號 {sid} 不在 DB students 表")
            enrolled = cur.execute(
                "select 1 from class_students where class_id=? and student_id=?",
                (class_id, stu[0])).fetchone()
            if enrolled is None:
                raise RuntimeError(f"學號 {sid} 未選修線性代數")

            note = (r.get("note") or "").strip()
            graded_at = (r.get("graded_at") or "").strip()
            full_note = (f"PaperGrade 掃描｜{note}" if note else "PaperGrade 掃描")
            if graded_at:
                full_note += f"｜登分時間 {graded_at}"

            exist = cur.execute(
                "select id, score from assignment_scores "
                "where assignment_id=? and student_id=?",
                (assign_id, stu[0])).fetchone()
            if exist:
                cur.execute(
                    "UPDATE assignment_scores SET score=?, note=?, recorded_by=?, "
                    "updated_at=CURRENT_TIMESTAMP WHERE id=?",
                    (score, full_note, TA_USER_ID, exist[0]),
                )
                audit(cur, "assignment_scores", exist[0], "UPDATE",
                      f"import_la_grades: {sid} {exist[1]}→{score}")
                stats["updated"] += 1
            else:
                cur.execute(
                    "INSERT INTO assignment_scores "
                    "(assignment_id, student_id, score, note, recorded_by) "
                    "VALUES (?,?,?,?,?)",
                    (assign_id, stu[0], score, full_note, TA_USER_ID),
                )
                audit(cur, "assignment_scores", new_id(cur), "INSERT",
                      f"import_la_grades: {sid} {score}")
                stats["scores"] += 1

        # ---- 自我驗證：管理學不受影響 ----
        chk = cur.execute(
            "select count(*) from class_students where class_id=1").fetchone()[0]
        if chk != 53:
            raise RuntimeError(f"管理學選課數 {chk} != 53（中止）")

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

    print(f"新增成績 {stats['scores']}｜更新 {stats['updated']}｜略過未登分 {stats['skipped']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
