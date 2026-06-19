#!/usr/bin/env python3
"""
成績通知信寄送腳本（EmailService 的命令列薄封裝）

信件範本、SMTP 設定與寄送記錄統一由系統的 EmailService 管理
（TUI 選單「13. 成績通知信」與本腳本共用同一套邏輯）。

使用方式：
    # 1. 預覽模式（預設）：只產生信件預覽檔，不寄送
    python3 scripts/send_grade_emails.py

    # 2. 測試模式：抽樣信件寄到自己的信箱驗收格式（預設 3 封）
    python3 scripts/send_grade_emails.py --test s12345678@ncnu.edu.tw

    # 3. 正式寄送（執行前需輸入 yes 確認；重跑會跳過已寄成功的人）
    python3 scripts/send_grade_emails.py --send

SMTP 帳密來源（擇一）：
    - 環境變數 NCNU_SMTP_USER / NCNU_SMTP_PASS
    - 未設定時執行期間互動輸入（密碼不回顯）
"""
import argparse
import sys
from pathlib import Path

# 加入 src 到路徑
PROJECT_ROOT = Path(__file__).resolve().parent.parent
SRC_ROOT = PROJECT_ROOT / "src"
sys.path.insert(0, str(SRC_ROOT))

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.email_service import EmailService

DB_PATH = PROJECT_ROOT / "data" / "grades.db"
CLASS_ID = 1
PREVIEW_DIR = PROJECT_ROOT / "output" / "email_previews"
SENT_LOG = PROJECT_ROOT / "output" / "sent_log.csv"  # 舊版 CSV 記錄（唯讀，防重寄）


def main() -> int:
    parser = argparse.ArgumentParser(description="成績通知信寄送腳本")
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--test", metavar="EMAIL",
        help="測試模式：抽樣信件全部寄到指定信箱（預設 3 封）"
    )
    group.add_argument(
        "--send", action="store_true",
        help="正式寄送給所有學生（需再次確認）"
    )
    parser.add_argument(
        "--limit", type=int, default=None,
        help="限制寄送/抽樣封數（測試模式預設 3）"
    )
    args = parser.parse_args()

    if not DB_PATH.exists():
        raise SystemExit(f"✗ 找不到資料庫：{DB_PATH}")

    db = DatabaseConnection(DB_PATH)
    db.initialize_schema()  # 冪等；確保 email_log 等新表存在
    try:
        service = EmailService(db)
        class_info, reports = service.collect_grade_report(CLASS_ID)
        print(f"班級：{class_info['name']}（{class_info['year']}-{class_info['semester']}）")
        print(f"學生：{len(reports)} 人")

        if args.send:
            already_sent = service.load_sent_ids(CLASS_ID, legacy_csv=SENT_LOG)
            to_send = sum(
                1 for r in reports
                if r["student"].student_id not in already_sent
            )
            if skipped := len(reports) - to_send:
                print(f"（已寄送過 {skipped} 人，本次自動跳過）")
            print(f"\n即將寄送 {to_send} 封成績通知信給學生本人。")
            if not to_send:
                print("沒有需要寄送的學生")
                return 0
            confirm = input("確定正式寄送？請輸入 yes: ").strip().lower()
            if confirm != "yes":
                print("已取消，未寄送任何信件")
                return 0

            sender, password = EmailService.get_smtp_credentials(
                service.get_settings()["email_smtp_user"]
            )
            result = service.send_emails(
                CLASS_ID, sender, password,
                limit=args.limit,
                legacy_csv=SENT_LOG,
            )
            print(
                f"\n寄送完成：成功 {result['success']} 封、"
                f"失敗 {result['fail']} 封、跳過 {result['skipped']} 人"
            )
            if result["fail"]:
                print("失敗名單記錄於資料庫 email_log，重新執行 --send 會自動補寄")
        elif args.test:
            sender, password = EmailService.get_smtp_credentials(
                service.get_settings()["email_smtp_user"]
            )
            print(f"\n測試模式：信件全部寄到 {args.test}\n")
            result = service.send_emails(
                CLASS_ID, sender, password,
                override_recipient=args.test,
                limit=args.limit,
            )
            print(f"\n寄送完成：成功 {result['success']} 封、失敗 {result['fail']} 封")
        else:
            preview_dir, count = service.write_previews(CLASS_ID, PREVIEW_DIR)
            print(f"✓ 已產生 {count} 封信件預覽：{preview_dir}")
            print("  確認內容無誤後，可用 --test 寄樣本到自己信箱，或 --send 正式寄送")
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
