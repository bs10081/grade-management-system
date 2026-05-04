#!/usr/bin/env python3
"""
匯入學生資料腳本
"""
from pathlib import Path
import sys

# 加入 src 到路徑
PROJECT_ROOT = Path(__file__).resolve().parent.parent
SRC_ROOT = PROJECT_ROOT / "src"
sys.path.insert(0, str(SRC_ROOT))

from grade_tui.database.connection import get_db
from grade_tui.services.export import ExcelService, initialize_default_data


def main():
    """執行匯入"""
    print("=== 成績管理系統 - 資料匯入 ===\n")

    # 初始化資料庫
    print("1. 初始化資料庫...")
    db = get_db()
    print("   ✓ 資料庫初始化完成\n")

    # 建立預設資料
    print("2. 建立預設資料（使用者、班級、權重）...")
    user, cls = initialize_default_data(db)
    print(f"   ✓ 使用者: {user.display_name} (ID: {user.id})")
    print(f"   ✓ 班級: {cls.name} {cls.year}-{cls.semester} (ID: {cls.id})")
    print(f"   ✓ 權重設定完成\n")

    excel_arg = sys.argv[1] if len(sys.argv) > 1 else ""
    if not excel_arg:
        print("3. 未提供 Excel 路徑，略過學生匯入。")
        print("   若要匯入學生，請執行:")
        print("   python3 scripts/import_students.py /path/to/students.xlsx")
        print("\n=== 初始化完成 ===")
        return 0

    # 匯入學生資料
    excel_path = Path(excel_arg).expanduser().resolve()

    if not excel_path.exists():
        print(f"   ✗ Excel 檔案不存在: {excel_path}")
        print("\n請確認檔案路徑是否正確")
        return 1

    print(f"3. 從 Excel 匯入學生資料...")
    print(f"   檔案: {excel_path}")

    excel_service = ExcelService(db)
    success, fail = excel_service.import_from_excel(excel_path, cls.id)

    print(f"   ✓ 成功匯入: {success} 位學生")
    if fail > 0:
        print(f"   ✗ 失敗: {fail} 筆")

    print("\n=== 匯入完成 ===")
    return 0


if __name__ == "__main__":
    sys.exit(main())
