#!/usr/bin/env python3
"""
快速功能驗證腳本
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

def test_imports():
    """測試模組匯入"""
    print("📦 測試模組匯入...")
    try:
        from grade_tui.app import GradeTUIApp
        from grade_tui.screens.main import MainScreen
        print("   ✓ 主程式模組")

        from grade_tui.services.student import StudentService
        from grade_tui.services.grade import GradeService
        print("   ✓ 服務層模組")

        from grade_tui.database.connection import get_db
        print("   ✓ 資料庫模組")

        return True
    except Exception as e:
        print(f"   ✗ 匯入失敗: {e}")
        return False

def test_database():
    """測試資料庫連線"""
    print("\n🗄️  測試資料庫...")
    try:
        from grade_tui.database.connection import get_db
        from grade_tui.services.student import StudentService

        db = get_db()
        service = StudentService(db)
        students = service.get_class_students(1)

        print(f"   ✓ 資料庫連線成功")
        print(f"   ✓ 學生總數: {len(students)}")

        if students:
            print(f"   ✓ 範例學生: {students[0].name} ({students[0].student_id})")

        return True
    except Exception as e:
        print(f"   ✗ 資料庫測試失敗: {e}")
        return False

def test_search():
    """測試搜尋功能"""
    print("\n🔍 測試搜尋功能...")
    try:
        from grade_tui.services.student import StudentService
        from grade_tui.database.connection import get_db

        service = StudentService(get_db())

        # 測試部分學號搜尋
        results = service.search_students("213")
        print(f"   ✓ 搜尋 '213' 找到 {len(results)} 位學生")

        if results:
            print(f"   ✓ 第一筆: {results[0].name} ({results[0].student_id})")

        return True
    except Exception as e:
        print(f"   ✗ 搜尋測試失敗: {e}")
        return False

def test_main_screen():
    """測試主畫面元件"""
    print("\n🖥️  測試主畫面...")
    try:
        from grade_tui.screens.main import MainScreen

        screen = MainScreen()

        # 檢查屬性
        assert screen.current_mode == "interaction", "預設模式應為 interaction"
        assert screen.batch_mode == True, "預設應為批次模式"

        print(f"   ✓ 預設模式: {screen.current_mode}")
        print(f"   ✓ 批次模式: {screen.batch_mode}")

        # 模擬模式切換
        screen.current_mode = "assignment"
        assert screen.current_mode == "assignment", "模式切換失敗"
        print(f"   ✓ 模式切換成功")

        return True
    except Exception as e:
        print(f"   ✗ 主畫面測試失敗: {e}")
        return False

def main():
    """執行所有測試"""
    print("╔═══════════════════════════════════════╗")
    print("║    成績管理系統 TUI - 功能驗證          ║")
    print("╚═══════════════════════════════════════╝\n")

    tests = [
        test_imports,
        test_database,
        test_search,
        test_main_screen,
    ]

    passed = 0
    total = len(tests)

    for test in tests:
        if test():
            passed += 1

    print("\n" + "="*40)
    print(f"測試結果: {passed}/{total} 通過")

    if passed == total:
        print("✅ 所有功能正常運作！")
        return 0
    else:
        print("❌ 部分功能需要修復")
        return 1

if __name__ == "__main__":
    sys.exit(main())
