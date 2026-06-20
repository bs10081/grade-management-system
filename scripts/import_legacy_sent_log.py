"""一次性把 output/sent_log.csv（版本化前的寄送記錄）匯入 email_log 當作版本 1。

升級為版本化寄送後，歷史批次需進入 email_log 才能：
  (a) 被 resolve_send_version 認定為已完成的 V1，讓下次「正式寄送」自動成為 V2；
  (b) 納入結構化稽核記錄（email_log），符合「每一次寄送都應該要有紀錄」。

具 idempotency：已存在的 (class_id, student_id, version=1) 記錄不重複匯入。
"""
import csv
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from grade_tui.database.connection import get_db, close_db

DB_PATH = ROOT / "data" / "grades.db"
CSV_PATH = ROOT / "output" / "sent_log.csv"
CLASS_ID = 1


def main():
    if not CSV_PATH.exists():
        print(f"找不到 {CSV_PATH}，略過匯入")
        return

    db = get_db(DB_PATH)  # 確保 migration 009（version 欄位）已套用
    existing = {
        r["student_id"]
        for r in db.fetchall(
            "SELECT DISTINCT student_id FROM email_log WHERE class_id = ? AND version = 1",
            (CLASS_ID,),
        )
    }

    imported = skipped = 0
    with open(CSV_PATH, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            sid = (row.get("student_id") or "").strip()
            status = (row.get("status") or "sent").strip() or "sent"
            if not sid or sid in existing:
                skipped += 1
                continue
            db.execute(
                """
                INSERT INTO email_log
                    (class_id, student_id, email, status, detail, version, created_at)
                VALUES (?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    CLASS_ID,
                    sid,
                    (row.get("email") or "").strip(),
                    status,
                    (row.get("detail") or "").strip(),
                    (row.get("timestamp") or "").strip() or None,
                ),
            )
            existing.add(sid)
            imported += 1

    latest = db.fetchone(
        "SELECT MAX(version) AS v FROM email_log WHERE class_id = ?", (CLASS_ID,)
    )["v"]
    sent_v1 = db.fetchone(
        "SELECT COUNT(DISTINCT student_id) AS n FROM email_log "
        "WHERE class_id = ? AND version = 1 AND status = 'sent'",
        (CLASS_ID,),
    )["n"]
    print(f"匯入 {imported} 筆、跳過 {skipped} 筆 → email_log V1")
    print(f"目前最新版本: V{latest}；V1 已成功寄送 {sent_v1} 人")
    print("下次「正式寄送給全班」將自動成為新版本 V2（全班重寄）")
    close_db()


if __name__ == "__main__":
    main()
