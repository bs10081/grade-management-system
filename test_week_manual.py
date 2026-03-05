#!/usr/bin/env python
"""
週次功能手動測試腳本
"""
from datetime import date, timedelta
from grade_tui.database.connection import get_db
from grade_tui.services.grade import GradeService
from grade_tui.services.class_service import ClassService

def test_week_features():
    """測試週次功能"""
    db = get_db()
    grade_service = GradeService(db)
    class_service = ClassService(db)

    print("="*60)
    print("測試週次自動判斷與加分記錄功能")
    print("="*60)

    # 1. 取得目前班級資訊
    print("\n1. 檢查班級資訊...")
    class_info = class_service.get_class(1)
    if class_info:
        print(f"   班級名稱: {class_info.name}")
        print(f"   學期: {class_info.year} 學年 第 {class_info.semester} 學期")
        print(f"   學期開始日期: {class_info.semester_start_date or '尚未設定'}")
        print(f"   總週數: {class_info.total_weeks} 週")
    else:
        print("   ✗ 找不到班級")
        return

    # 2. 設定學期配置
    print("\n2. 設定學期配置...")
    start_date = date(2026, 2, 24)  # 2026-02-24 是星期二
    try:
        class_service.update_semester_config(
            class_id=1,
            semester_start_date=start_date,
            total_weeks=16
        )
        print(f"   ✓ 學期開始日期已設定為: {start_date}")
        print("   ✓ 總週數已設定為: 16 週")
    except Exception as e:
        print(f"   ✗ 設定失敗: {e}")
        return

    # 3. 測試週次計算
    print("\n3. 測試週次計算...")
    test_dates = [
        (start_date, "開始日期"),
        (start_date + timedelta(days=7), "第二週"),
        (start_date + timedelta(days=14), "第三週"),
        (date.today(), "今天"),
    ]

    for test_date, desc in test_dates:
        week = grade_service.get_current_week(1, test_date)
        if week:
            print(f"   {desc} ({test_date}): 第 {week} 週")
        else:
            print(f"   {desc} ({test_date}): 學期未開始或已結束")

    # 4. 查看週次摘要
    print("\n4. 查看週次加分記錄摘要...")
    summary = grade_service.get_week_summary(1)
    if summary:
        for week, count in sorted(summary.items()):
            print(f"   第 {week:2d} 週: {count} 筆")
    else:
        print("   尚無加分記錄")

    # 5. 完成
    print("\n" + "="*60)
    print("測試完成！")
    print("="*60)
    print("\n提示: 請執行 ./run.sh 啟動系統進行完整測試")
    print("新功能:")
    print("  - 選項 1: 課堂互動加分 (會顯示目前週次)")
    print("  - 選項 7: 查看加分記錄（按週）")
    print("  - 選項 8: 學期設定")

if __name__ == "__main__":
    test_week_features()
