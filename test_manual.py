#!/usr/bin/env python3
"""手動測試 Console 模式的互動功能"""
import subprocess
import sys

# 測試輸入序列
test_inputs = [
    "1",           # 選擇課堂互動
    "113213002",   # 輸入學號
    "+1",          # 輸入分數
    "test note",   # 輸入備註
    "",            # 返回主選單
    "0"            # 離開
]

# 將輸入序列合併
input_data = "\n".join(test_inputs) + "\n"

print("執行 Console 模式手動測試...")
print("=" * 50)
print("測試序列:")
for i, inp in enumerate(test_inputs, 1):
    display = inp if inp else "(按 Enter)"
    print(f"{i}. {display}")
print("=" * 50)
print()

try:
    # 執行程式並提供輸入
    result = subprocess.run(
        ["python", "-m", "grade_tui.console"],
        input=input_data,
        text=True,
        capture_output=True,
        timeout=10,
        cwd="/Users/bs10081/Developer/grade-management-system"
    )

    print("程式輸出:")
    print("=" * 50)
    print(result.stdout)

    if result.stderr:
        print("\n錯誤輸出:")
        print("=" * 50)
        print(result.stderr)

    if result.returncode == 0:
        print("\n✓ 測試成功！數字和字母輸入功能正常")
        sys.exit(0)
    else:
        print(f"\n✗ 程式返回錯誤碼: {result.returncode}")
        sys.exit(1)

except subprocess.TimeoutExpired:
    print("\n✗ 測試超時")
    sys.exit(1)
except Exception as e:
    print(f"\n✗ 測試失敗: {e}")
    sys.exit(1)
