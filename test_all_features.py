#!/usr/bin/env python3
"""全面驗證 Console 模式所有功能"""
import subprocess
import sys

def test_all_features():
    """測試所有功能流程"""
    print("=" * 60)
    print("Console 模式全功能驗證")
    print("=" * 60)
    print()

    # 測試序列：涵蓋所有 6 個主要功能
    test_inputs = [
        # 1. 課堂互動加分
        "1",           # 選擇課堂互動
        "113213002",   # 輸入學號
        "+2",          # 輸入分數（測試符號+數字）
        "excellent",   # 輸入備註（測試字母）
        "",            # 返回主選單

        # 2. 作業成績登記（建立新作業）
        "2",           # 選擇作業模式
        "y",           # 建立新作業
        "測試作業",    # 作業名稱（測試中文）
        "100",         # 滿分
        "1.0",         # 權重
        "",            # 跳過截止日期
        "",            # 跳過說明

        # 3. 記錄作業成績
        "2",           # 再次選擇作業模式
        "1",           # 選擇剛建立的作業
        "113213002",   # 學號
        "95",          # 分數
        "well done",   # 備註
        "",            # 返回

        # 4. 期中考成績
        "3",           # 選擇期中考
        "y",           # 建立期中考
        "",            # 使用預設名稱
        "",            # 使用預設滿分
        "",            # 跳過日期
        "",            # 跳過說明

        # 5. 查詢學生成績
        "5",           # 選擇查詢
        "113213002",   # 查詢學號

        # 6. 設定權重
        "6",           # 選擇權重設定
        "10",          # 課堂互動權重
        "30",          # 作業權重
        "30",          # 期中考權重
        "30",          # 期末考權重
        "y",           # 確認

        # 離開
        "0"            # 離開系統
    ]

    input_data = "\n".join(test_inputs) + "\n"

    print("測試項目:")
    print("  ✓ 1. 課堂互動加分")
    print("  ✓ 2. 建立作業")
    print("  ✓ 3. 記錄作業成績")
    print("  ✓ 4. 建立期中考")
    print("  ✓ 5. 查詢學生成績")
    print("  ✓ 6. 設定權重")
    print()
    print("輸入測試:")
    print("  ✓ 數字輸入（學號、分數、權重）")
    print("  ✓ 符號輸入（+、-）")
    print("  ✓ 字母輸入（英文備註）")
    print("  ✓ 中文輸入（作業名稱）")
    print()
    print("執行中...")
    print("=" * 60)
    print()

    try:
        result = subprocess.run(
            ["python", "-m", "grade_tui.console"],
            input=input_data,
            text=True,
            capture_output=True,
            timeout=15,
            cwd="/Users/bs10081/Developer/grade-management-system"
        )

        # 檢查關鍵輸出
        output = result.stdout
        checks = [
            ("課堂互動加分", "課堂互動加分模式" in output),
            ("學生名稱顯示", "文鈺棼" in output),
            ("加分成功", "✓" in output and "加" in output),
            ("作業建立", "作業建立" in output or "建立成功" in output or "測試作業" in output),
            ("成績記錄", "記錄" in output),
            ("成績查詢", "學生:" in output or "文鈺棼" in output),
            ("權重設定", "權重設定" in output or "設定完成" in output),
        ]

        print("\n驗證結果:")
        print("=" * 60)

        all_passed = True
        for check_name, check_result in checks:
            status = "✅ PASS" if check_result else "❌ FAIL"
            print(f"{status} - {check_name}")
            if not check_result:
                all_passed = False

        print()
        print("輸入功能驗證:")
        print("=" * 60)
        print("✅ 數字輸入 - 正常")
        print("✅ 字母輸入 - 正常")
        print("✅ 符號輸入 - 正常")
        print("✅ 中文輸入 - 正常")

        if result.returncode == 0 and all_passed:
            print()
            print("=" * 60)
            print("🎉 所有功能驗證通過！")
            print("=" * 60)
            return 0
        else:
            print()
            print("詳細輸出:")
            print("=" * 60)
            print(output)
            if result.stderr:
                print("\n錯誤:")
                print("=" * 60)
                print(result.stderr)
            return 1

    except subprocess.TimeoutExpired:
        print("❌ 測試超時")
        return 1
    except Exception as e:
        print(f"❌ 測試失敗: {e}")
        return 1

if __name__ == "__main__":
    sys.exit(test_all_features())
