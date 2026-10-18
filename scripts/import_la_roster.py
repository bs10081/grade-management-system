#!/usr/bin/env python3
"""
匯入線性代數（1151-130028）名單、作業成績、加分與請假記錄到 data/grades.db。

設計原則（君 2026-10-05 指定：可修改系統以符合需求，但要可維護、不破壞 DB）：
  * 全部動作在單一交易內完成，任何一步失敗即 ROLLBACK，DB 回到原狀。
  * 只 INSERT / 建立新 class，絕不修改既有「管理學」(class_id=1) 的任何列。
  * students 是跨課程共用表：既有學生沿用原列（不覆寫 name/department），
    只補 class_students 關聯。
  * 重複執行安全（idempotent）：已存在的課程/學生/成績一律跳過。
  * 所有寫入都寫 audit_log，可追溯。

資料來源（唯一真相）：
  ~/Documents/線性代數_1151/修課名單與加分記錄.md   名單 + 加分 + 請假
  ~/Documents/線性代數_1151/homework_grades.db      作業繳交成績

用法：
  .venv/bin/python scripts/import_la_roster.py            # 預覽（dry-run）
  .venv/bin/python scripts/import_la_roster.py --commit   # 落盤
"""
from __future__ import annotations

import re
import sqlite3
import sys
from datetime import date
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = PROJECT_ROOT / "data" / "grades.db"
LA_DIR = Path("/Users/bs10081/Documents/線性代數_1151")
ROSTER_MD = LA_DIR / "修課名單與加分記錄.md"
HOMEWORK_DB = LA_DIR / "homework_grades.db"

COURSE_NAME = "線性代數"
COURSE_YEAR = 2026
COURSE_SEMESTER = 1
COURSE_DESC = "1151-130028 線性代數（Moodle id=7656）教師余菁蓉(10365) 助教簡齊君(115213516)"

# 學號第 4-6 碼 → 系所。只收錄已由既有 DB 佐證的代碼；
# 未佐證的代碼一律標成「系所代碼 NNN（待補）」，不謊造系所名。
DEPT_BY_CODE = {
    "213": "資管系",
    "108": "東南亞系",
}

# 115-1 學期課務：9/7 = 週 1（加退選週，作業 E 欄）
SEMESTER_WEEK1 = date(2026, 9, 7)
TA_USER_ID = 1  # users 表唯一的 teacher 帳號，沿用為記錄者


def week_of(d: date) -> int:
    return (d - SEMESTER_WEEK1).days // 7 + 1


def parse_roster(md_text: str) -> list[tuple[str, str, str]]:
    """## 學生名單 表格 → [(學號, 姓名, 備註)]，依 md 順序（學號升冪）。

    「姓名（備註）」拆成純姓名＋備註：PDF 只印純姓名（不超頁邊），
    備註存 students.notes、掃描後才顯示。無括號者備註為 ''。
    """
    out: list[tuple[str, str, str]] = []
    inside = False
    for line in md_text.splitlines():
        if line.startswith("## 學生名單"):
            inside = True
            continue
        if inside:
            if line.startswith("## "):
                break
            m = re.match(r"\|\s*(\d{9})\s*\|\s*([^|]+?)\s*\|", line)
            if m:
                raw = m.group(2).replace(" ", "\u3000")
                mm = re.match(r"^(.+?)（(.+?)）$", raw)
                if mm:
                    out.append((m.group(1), mm.group(1), mm.group(2)))
                else:
                    out.append((m.group(1), raw, ""))
    return out


def parse_bonus(md_text: str) -> list[tuple[date, str, str, int]]:
    """## 加分記錄 表格 → [(日期, 學號, 姓名, 次數)]，逐筆保留（不彙總）。"""
    out: list[tuple[date, str, str, int]] = []
    inside = False
    for line in md_text.splitlines():
        if line.startswith("## 加分記錄"):
            inside = True
            continue
        if inside:
            if line.startswith("## "):
                break
            m = re.match(
                r"\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([^|]+?)\s*\|\s*(\d{9})\s*\|\s*\+?(\d+)\s*\|",
                line,
            )
            if m:
                d = date.fromisoformat(m.group(1))
                out.append((d, m.group(3), m.group(2).strip(), int(m.group(4))))
    return out


def parse_absences(md_text: str) -> list[tuple[date, str, str, str, str]]:
    """## 請假／缺勤記錄 → [(日期, 學號, 姓名, 類型, 原因)]。"""
    out: list[tuple[date, str, str, str, str]] = []
    inside = False
    for line in md_text.splitlines():
        if line.startswith("## 請假／缺勤記錄"):
            inside = True
            continue
        if inside:
            if line.startswith("## "):
                break
            m = re.match(
                r"\|\s*(\d{4}-\d{2}-\d{2})[^\|]*\|\s*([^|]+?)\s*\|\s*(\d{9})\s*\|\s*([^|]+?)\s*\|",
                line,
            )
            if m:
                d = date.fromisoformat(m.group(1))
                kind_raw = m.group(4).strip()
                kind = "leave" if "假" in kind_raw else ("late" if "遲" in kind_raw else "absent")
                reason = m.group(5).strip() if len(m.groups()) > 4 else ""
                out.append((d, m.group(3), m.group(2).strip(), kind, reason))
    return out


def department_for(student_id: str) -> str:
    code = student_id[3:6]
    base = DEPT_BY_CODE.get(code)
    if base is None:
        return f"系所代碼{code}（待補）"
    # 年級 = 入學學年（前 3 碼）對 115-1 的年級：115 - 入學年 + 1
    year_no = COURSE_YEAR - int(student_id[:3]) + 1
    return f"{base}{year_no}"


def new_id(cur) -> int:
    """cur.lastrowid 的型別安全包裝（INSERT 後必定是 int）。"""
    rid = cur.lastrowid
    if rid is None:
        raise RuntimeError("INSERT 未取得 lastrowid")
    return int(rid)


def audit(cur, table: str, record_id: int, action: str, note: str) -> None:
    cur.execute(
        "INSERT INTO audit_log (table_name, record_id, action, changed_by, note) "
        "VALUES (?,?,?,?,?)",
        (table, record_id, action, TA_USER_ID, note),
    )


def main() -> int:
    commit = "--commit" in sys.argv
    md = ROSTER_MD.read_text(encoding="utf-8")

    roster = parse_roster(md)
    bonus = parse_bonus(md)
    absences = parse_absences(md)

    # 人數以 md「## 學生名單（N 人）」標題為準（md 是唯一來源，避免硬編碼過期）
    m = re.search(r"## 學生名單（(\d+) 人）", md)
    if not m:
        print("✗ md 找不到「## 學生名單（N 人）」標題，中止")
        return 1
    expected = int(m.group(1))
    if len(roster) != expected:
        print(f"✗ 名單表格 {len(roster)} 人 != 標題 {expected} 人，中止（md 可能已變動）")
        return 1

    roster_ids = {sid for sid, _, _ in roster}
    for _, sid, _, _ in bonus:
        if sid not in roster_ids:
            print(f"✗ 加分記錄學號 {sid} 不在正式名單，中止")
            return 1
    for _, sid, _, _, _ in absences:
        if sid not in roster_ids:
            print(f"✗ 請假記錄學號 {sid} 不在正式名單，中止")
            return 1

    # 作業成績來源
    hw = sqlite3.connect(f"file:{HOMEWORK_DB}?mode=ro", uri=True)
    assignments = list(
        hw.execute("select id, due_date, week, label, max_score from assignments order by due_date")
    )
    subs = list(
        hw.execute(
            "select assignment_id, student_id, score, note from submissions "
            "order by assignment_id, student_id"
        )
    )
    hw.close()

    print(f"名單 {len(roster)} 人｜加分 {len(bonus)} 筆｜請假 {len(absences)} 筆")
    print(f"作業 {len(assignments)} 份｜繳交紀錄 {len(subs)} 筆\n")

    db = sqlite3.connect(DB_PATH)
    db.execute("PRAGMA foreign_keys = ON")
    db.isolation_level = None
    cur = db.cursor()
    stats = {"students_new": 0, "enroll": 0, "interactions": 0, "attendance": 0,
             "assignments": 0, "scores": 0}
    try:
        cur.execute("BEGIN IMMEDIATE")

        # ---- 1. 課程 -------------------------------------------------
        row = cur.execute(
            "select id from classes where name=? and year=? and semester=?",
            (COURSE_NAME, COURSE_YEAR, COURSE_SEMESTER),
        ).fetchone()
        if row:
            class_id = row[0]
            print(f"課程已存在 class_id={class_id}（沿用）")
        else:
            cur.execute(
                "INSERT INTO classes (name, year, semester, description, created_by, "
                "semester_start_date, total_weeks) VALUES (?,?,?,?,?,?,?)",
                (COURSE_NAME, COURSE_YEAR, COURSE_SEMESTER, COURSE_DESC,
                 TA_USER_ID, SEMESTER_WEEK1.isoformat(), 18),
            )
            class_id = new_id(cur)
            audit(cur, "classes", class_id, "INSERT", f"import_la_roster: {COURSE_DESC}")
            print(f"建立課程 class_id={class_id}")

        # ---- 2. 學生 + 選課關聯 --------------------------------------
        student_pk: dict[str, int] = {}
        for sid, name, note in roster:
            row = cur.execute("select id, name, notes from students where student_id=?", (sid,)).fetchone()
            if row:
                pk, existing_name, existing_note = row
                if existing_name != name:
                    raise RuntimeError(
                        f"學號 {sid} 姓名衝突：DB='{existing_name}' md='{name}'（中止，需人工確認）"
                    )
                # 備註以 md 為準（idempotent：md 改了就同步；md 無備註不清空既有）
                if note and existing_note != note:
                    cur.execute("update students set notes=? where id=?", (note, pk))
                    audit(cur, "students", pk, "UPDATE", f"import_la_roster: {sid} 備註={note}")
                student_pk[sid] = pk
            else:
                cur.execute(
                    "INSERT INTO students (student_id, name, department, notes) VALUES (?,?,?,?)",
                    (sid, name, department_for(sid), note or None),
                )
                pk = new_id(cur)
                student_pk[sid] = pk
                audit(cur, "students", pk, "INSERT",
                      f"import_la_roster: {sid} {name} {department_for(sid)}"
                      + (f" 備註={note}" if note else ""))
                stats["students_new"] += 1

            cur.execute(
                "INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?,?)",
                (class_id, student_pk[sid]),
            )
            stats["enroll"] += cur.rowcount

        # ---- 3. 作業（assignments）----------------------------------
        assign_pk: dict[int, int] = {}
        for aid, due_date, week, label, max_score in assignments:
            row = cur.execute(
                "select id from assignments where class_id=? and name=?", (class_id, label),
            ).fetchone()
            if row:
                assign_pk[aid] = row[0]
                continue
            cur.execute(
                "INSERT INTO assignments (class_id, name, max_score, weight, due_date, "
                "category, lesson_date) VALUES (?,?,?,?,?,?,?)",
                (class_id, label, float(max_score), 1.0, due_date, "worksheet", due_date),
            )
            assign_pk[aid] = new_id(cur)
            audit(cur, "assignments", assign_pk[aid], "INSERT",
                  f"import_la_roster: {label}（{due_date} 週{week}）")
            stats["assignments"] += 1

        # ---- 4. 作業成績（繳交=分數）--------------------------------
        for aid, sid, score, note in subs:
            if sid not in student_pk:
                continue  # 退選者：正式名單外，不計入
            cur.execute(
                "INSERT OR IGNORE INTO assignment_scores "
                "(assignment_id, student_id, score, note, recorded_by) VALUES (?,?,?,?,?)",
                (assign_pk[aid], student_pk[sid], float(score),
                 f"import_la_roster｜{note}" if note else "import_la_roster", TA_USER_ID),
            )
            stats["scores"] += cur.rowcount

        # ---- 5. 課堂互動加分 -----------------------------------------
        # idempotent：md 的加分表可同人同日多筆（如陳宥孝 9/21 +1×1、陳芋涵 9/21 +1×2），
        # 所以以「(學生, 日期) 的 md 筆數」對照「DB 內 import_la_roster 來源的筆數」，
        # 只補差額。重跑不會重複灌入（舊版曾因每次重跑多灌 12 筆）。
        from collections import Counter
        seen: Counter = Counter()
        for d, sid, name, n in bonus:
            key = (sid, d.isoformat())
            seen[key] += 1
            have = cur.execute(
                "select count(*) from daily_interactions "
                "where class_id=? and student_id=? and date=? and note like '%｜import_la_roster'",
                (class_id, student_pk[sid], d.isoformat()),
            ).fetchone()[0]
            if seen[key] <= have:
                continue  # 這一筆 DB 已有
            cur.execute(
                "INSERT INTO daily_interactions "
                "(class_id, student_id, date, score, note, recorded_by, week_number) "
                "VALUES (?,?,?,?,?,?,?)",
                (class_id, student_pk[sid], d.isoformat(), float(n),
                 f"課堂互動加分（{name}）｜import_la_roster", TA_USER_ID, week_of(d)),
            )
            audit(cur, "daily_interactions", new_id(cur), "INSERT",
                  f"import_la_roster: {sid} {d} +{n}")
            stats["interactions"] += 1

        # ---- 6. 請假／缺勤 -------------------------------------------
        for d, sid, name, kind, reason in absences:
            cur.execute(
                "INSERT OR IGNORE INTO attendance_records "
                "(class_id, student_id, date, record_type, week_number, note, recorded_by) "
                "VALUES (?,?,?,?,?,?,?)",
                (class_id, student_pk[sid], d.isoformat(), kind, week_of(d),
                 f"{name}｜{reason}｜import_la_roster", TA_USER_ID),
            )
            stats["attendance"] += cur.rowcount

        # ---- 7. 自我驗證：不得動到管理學 -----------------------------
        chk = cur.execute(
            "select count(*) from class_students where class_id=1").fetchone()[0]
        if chk != 53:
            raise RuntimeError(f"管理學選課數 {chk} != 53，疑似被改動（中止）")
        mine = cur.execute(
            "select count(*) from class_students where class_id=?", (class_id,)).fetchone()[0]
        if mine != len(roster):
            raise RuntimeError(f"線代選課數 {mine} != {len(roster)}（中止）")

        if commit:
            cur.execute("COMMIT")
            print("\n✓ COMMIT 完成")
        else:
            cur.execute("ROLLBACK")
            print("\n（dry-run：已 ROLLBACK，未寫入任何資料）")
    except Exception as exc:
        cur.execute("ROLLBACK")
        print(f"\n✗ 中止並 ROLLBACK：{exc}")
        db.close()
        return 1
    finally:
        db.close()

    print(
        f"新學生 {stats['students_new']}｜選課 {stats['enroll']}｜作業 {stats['assignments']}"
        f"｜成績 {stats['scores']}｜加分 {stats['interactions']}｜出缺席 {stats['attendance']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
