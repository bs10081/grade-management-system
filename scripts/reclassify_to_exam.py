"""一次性重分類：把 AI Agent Engineer Workshop 從作業搬成第三個考試，
並把其餘作業標記為作業 / 學習單。

設計重點（順序不可亂）：
1. 先放寬 exams.exam_type CHECK（SQLite 需重建表；exam_scores 以 ON DELETE
   CASCADE 指向 exams，故重建時必須在交易外關閉 foreign_keys，否則 DROP TABLE
   會連帶刪光 exam_scores）。
2. 建 workshop 考試 → 先把成績複製到 exam_scores → 驗證筆數 → 才刪舊作業
   （刪作業會 cascade 清掉它的 assignment_scores）。
3. 標記 category：作業 = {7,11}，其餘 = 學習單。

本腳本具 idempotency 守衛：workshop 考試已存在則不重複搬移；分類 UPDATE 本身冪等。
依賴 get_db() 會先自動套用 migration 006/007（加 category 欄、擴充 grade_weights）。
"""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from grade_tui.database.connection import get_db, close_db
from grade_tui.services.audit_service import AuditService

DB_PATH = ROOT / "data" / "grades.db"
CLASS_ID = 1
AI_WORKSHOP_ASSIGNMENT_ID = 10
ASSIGNMENT_IDS = (7, 11)          # 真作業：閱讀心得、作業二 Donald Trump
RECORDED_BY = 1


def _exam_check_has_workshop(conn) -> bool:
    row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='exams'"
    ).fetchone()
    return bool(row and row["sql"] and "'workshop'" in row["sql"])


def relax_exam_type_check(conn) -> None:
    """以 12-step 重建放寬 exams.exam_type CHECK（FK 安全）。"""
    if _exam_check_has_workshop(conn):
        print("· exams CHECK 已含 workshop，略過重建")
        return

    print("· 重建 exams 表放寬 exam_type CHECK（foreign_keys 暫時關閉）")
    conn.execute("PRAGMA foreign_keys=OFF")
    conn.execute("BEGIN")
    try:
        conn.execute(
            """
            CREATE TABLE exams_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                class_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                exam_type TEXT NOT NULL CHECK(exam_type IN ('midterm', 'final', 'workshop')),
                max_score REAL NOT NULL DEFAULT 100,
                exam_date DATE,
                description TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            INSERT INTO exams_new (id, class_id, name, exam_type, max_score, exam_date, description, created_at)
            SELECT id, class_id, name, exam_type, max_score, exam_date, description, created_at FROM exams
            """
        )
        conn.execute("DROP TABLE exams")
        conn.execute("ALTER TABLE exams_new RENAME TO exams")
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        conn.execute("PRAGMA foreign_keys=ON")
        raise

    fk = conn.execute("PRAGMA foreign_key_check").fetchall()
    if fk:
        raise RuntimeError(f"exams 重建後外鍵檢查失敗：{[tuple(r) for r in fk]}")
    conn.execute("PRAGMA foreign_keys=ON")


def main():
    db = get_db(DB_PATH)          # 觸發 migration 006/007
    conn = db.connect()
    audit = AuditService(db)

    print(f"資料庫：{DB_PATH}\n")

    # Step 1 — 放寬 exams CHECK
    relax_exam_type_check(conn)

    # Step 2 — 搬移 AI Workshop（idempotency 守衛）
    existing = db.fetchone(
        "SELECT id FROM exams WHERE class_id=? AND exam_type='workshop'",
        (CLASS_ID,),
    )
    if existing:
        print(f"· workshop 考試已存在 (exam id={existing['id']})，略過搬移成績")
    else:
        asn = db.fetchone(
            "SELECT name, max_score FROM assignments WHERE id=? AND class_id=?",
            (AI_WORKSHOP_ASSIGNMENT_ID, CLASS_ID),
        )
        if not asn:
            raise RuntimeError(
                f"找不到 assignment id={AI_WORKSHOP_ASSIGNMENT_ID}（AI Workshop），無法搬移"
            )
        src_count = db.fetchone(
            "SELECT COUNT(*) AS c FROM assignment_scores WHERE assignment_id=?",
            (AI_WORKSHOP_ASSIGNMENT_ID,),
        )["c"]

        cur = conn.execute(
            "INSERT INTO exams (class_id, name, exam_type, max_score) VALUES (?, ?, 'workshop', ?)",
            (CLASS_ID, asn["name"], float(asn["max_score"])),
        )
        exam_id = cur.lastrowid

        conn.execute(
            """
            INSERT INTO exam_scores (exam_id, student_id, score, note, recorded_by, created_at, updated_at)
            SELECT ?, student_id, score, note, recorded_by, created_at, updated_at
            FROM assignment_scores WHERE assignment_id=?
            """,
            (exam_id, AI_WORKSHOP_ASSIGNMENT_ID),
        )
        moved = db.fetchone(
            "SELECT COUNT(*) AS c FROM exam_scores WHERE exam_id=?", (exam_id,)
        )["c"]
        if moved != src_count:
            raise RuntimeError(f"成績搬移筆數不符：來源 {src_count} != 搬入 {moved}")

        # 先複製、驗證後才刪（刪作業會 cascade 清掉其 assignment_scores）
        conn.execute(
            "DELETE FROM assignments WHERE id=?", (AI_WORKSHOP_ASSIGNMENT_ID,)
        )
        print(f"· 已建立 workshop 考試 (exam id={exam_id})，搬入 {moved} 筆成績，刪除舊作業 id={AI_WORKSHOP_ASSIGNMENT_ID}")

        audit.log(
            RECORDED_BY, "INSERT", "exams", exam_id,
            note=f"AI Agent Engineer Workshop 改列考試，搬入 {moved} 筆成績",
        )
        audit.log(
            RECORDED_BY, "DELETE", "assignments", AI_WORKSHOP_ASSIGNMENT_ID,
            note="AI Workshop 從作業移除（已搬到考試 workshop）",
        )

    # Step 3 — 標記 category（冪等）：作業 = {7,11}，其餘 = 學習單
    conn.execute(
        f"UPDATE assignments SET category='assignment' WHERE class_id=? AND id IN ({','.join('?' * len(ASSIGNMENT_IDS))})",
        (CLASS_ID, *ASSIGNMENT_IDS),
    )
    conn.execute(
        f"UPDATE assignments SET category='worksheet' WHERE class_id=? AND id NOT IN ({','.join('?' * len(ASSIGNMENT_IDS))})",
        (CLASS_ID, *ASSIGNMENT_IDS),
    )

    # 版本註記 + 最終外鍵檢查
    conn.execute(
        "INSERT OR IGNORE INTO schema_migrations (version) VALUES ('008_move_ai_workshop_to_exam')"
    )
    fk = db.fetchall("PRAGMA foreign_key_check")
    if fk:
        raise RuntimeError(f"最終外鍵檢查失敗：{[tuple(r) for r in fk]}")

    # 摘要
    print("\n=== 結果 ===")
    print("作業 / 學習單分類：")
    for r in db.fetchall(
        "SELECT id, name, category FROM assignments WHERE class_id=? ORDER BY category, id",
        (CLASS_ID,),
    ):
        print(f"  [{r['category']:9}] id={r['id']:<3} {r['name']}")
    print("\n考試：")
    for r in db.fetchall(
        "SELECT id, name, exam_type, max_score, (SELECT COUNT(*) FROM exam_scores WHERE exam_id=exams.id) AS n "
        "FROM exams WHERE class_id=? ORDER BY id",
        (CLASS_ID,),
    ):
        print(f"  {r['exam_type']:9} id={r['id']:<3} {r['name']} (滿分 {r['max_score']:g}, {r['n']} 筆)")

    close_db()
    print("\n完成。")


if __name__ == "__main__":
    main()
