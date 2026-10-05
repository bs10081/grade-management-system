"""Console 模式測試"""
import pytest
from unittest.mock import Mock, patch
from pathlib import Path
import tempfile
import sqlite3

from grade_tui.console import ConsoleGradeSystem
from grade_tui.database.connection import DatabaseConnection


@pytest.fixture
def temp_db():
    """建立臨時測試資料庫"""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as f:
        db_path = Path(f.name)

    # 建立資料庫連線並初始化結構
    db = DatabaseConnection(db_path)
    db.initialize_schema()

    # 建立測試資料
    db.execute(
        "INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
        ("test_user", "測試使用者", "teacher")
    )

    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
        ("測試課程", 2026, 2, 1)
    )

    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213002", "文鈺棼", "資工系一年級")
    )

    db.execute(
        "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)",
        (1, 1)
    )

    yield db

    # 清理
    db.close()
    db_path.unlink()


class TestConsoleGradeSystem:
    """Console 系統測試"""

    def test_init(self, temp_db):
        """測試系統初始化"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            assert system.db is not None
            assert system.student_service is not None
            assert system.grade_service is not None
            assert system.current_class_id == 1
            assert system.current_user_id == 1

    def test_show_current_class(self, temp_db, capsys):
        """測試顯示當前班級"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            system._show_current_class()

            captured = capsys.readouterr()
            assert "測試課程" in captured.out
            assert "2026" in captured.out
            assert "2" in captured.out

    def test_interaction_mode_add_score(self, temp_db, monkeypatch):
        """測試課堂互動加分 - 成功案例"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "113213002",  # 學號
                "+1",         # 分數
                "good question",  # 備註
                ""            # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            # 執行課堂互動
            system._interaction_mode()

            # 驗證分數已記錄
            score = system.grade_service.get_student_interaction_score(1, 1)
            assert score == 1.0

    def test_interaction_mode_default_score(self, temp_db, monkeypatch):
        """測試課堂互動加分 - 使用預設分數"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（分數留空使用預設值）
            inputs = iter([
                "113213002",  # 學號
                "",           # 分數（預設 +1）
                "",           # 備註
                ""            # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._interaction_mode()

            # 驗證分數已記錄
            score = system.grade_service.get_student_interaction_score(1, 1)
            assert score == 1.0

    def test_interaction_mode_student_not_found(self, temp_db, monkeypatch, capsys):
        """測試課堂互動加分 - 學生不存在"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "999999999",  # 不存在的學號
                ""            # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._interaction_mode()

            captured = capsys.readouterr()
            assert "找不到學號" in captured.out

    def test_interaction_mode_invalid_score(self, temp_db, monkeypatch, capsys):
        """測試課堂互動加分 - 無效的分數"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "113213002",  # 學號
                "abc",        # 無效的分數
                ""            # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._interaction_mode()

            captured = capsys.readouterr()
            assert "無效的分數" in captured.out

    def test_create_assignment(self, temp_db, monkeypatch):
        """測試建立作業"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "1",           # 類別：作業
                "作業一",      # 作業名稱
                "100",         # 滿分
                "1.0",         # 權重
                "2026-03-15",  # 截止日期
                "測試作業"     # 說明
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._create_assignment()

            # 驗證作業已建立
            sql = "SELECT * FROM assignments WHERE name = ?"
            row = temp_db.fetchone(sql, ("作業一",))
            assert row is not None
            assert row['name'] == "作業一"
            assert float(row['max_score']) == 100.0

    def test_query_student_grade(self, temp_db, monkeypatch, capsys):
        """測試查詢學生成績"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 先加入一些測試資料
            system.grade_service.add_daily_interaction(
                class_id=1,
                student_id=1,
                score=2.0,
                recorded_by=1,
                note="測試"
            )

            # 模擬使用者輸入
            inputs = iter(["113213002"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._query_student_grade()

            captured = capsys.readouterr()
            assert "文鈺棼" in captured.out
            assert "課堂互動" in captured.out
            assert "2.0" in captured.out

    def test_set_weights(self, temp_db, monkeypatch):
        """測試設定權重"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（六類別，總和 100% → 不需確認）
            inputs = iter([
                "10",   # 課堂互動
                "0",    # 學習單
                "30",   # 作業
                "30",   # 期中考
                "30",   # 期末考
                "0",    # AI Workshop
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._set_weights()

            # 驗證權重已設定
            weights = system.grade_service.get_class_weights(1)
            assert weights['interaction'] == 10.0
            assert weights['worksheet'] == 0.0
            assert weights['assignment'] == 30.0
            assert weights['midterm'] == 30.0
            assert weights['final'] == 30.0
            assert weights['workshop'] == 0.0

    def test_set_weights_invalid_total(self, temp_db, monkeypatch, capsys):
        """測試設定權重 - 總和不等於 100%"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（六類別，總和為 110%）
            inputs = iter([
                "40",   # 課堂互動
                "0",    # 學習單
                "30",   # 作業
                "30",   # 期中考
                "10",   # 期末考（總和 = 110）
                "0",    # AI Workshop
                "n"     # 不確認
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._set_weights()

            captured = capsys.readouterr()
            assert "警告" in captured.out
            assert "110" in captured.out


    def test_assignment_mode_record_scores(self, temp_db, monkeypatch):
        """測試作業成績登記"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 先建立作業
            assignment = system.grade_service.create_assignment(
                class_id=1,
                name="測試作業",
                max_score=100.0,
                weight=1.0
            )

            # 模擬使用者輸入
            inputs = iter([
                "1",           # 選擇第一個作業
                "113213002",   # 學號
                "85",          # 分數
                "good work",   # 備註
                ""             # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._assignment_mode()

            # 驗證作業成績已記錄
            sql = """
                SELECT score FROM assignment_scores
                WHERE assignment_id = ? AND student_id = ?
            """
            row = temp_db.fetchone(sql, (assignment.id, 1))
            assert row is not None
            assert float(row['score']) == 85.0

    def test_assignment_mode_no_assignments(self, temp_db, monkeypatch, capsys):
        """測試作業模式 - 無作業時"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（不建立作業）
            inputs = iter(["n"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._assignment_mode()

            captured = capsys.readouterr()
            assert "尚未建立作業" in captured.out

    def test_assignment_mode_create_new(self, temp_db, monkeypatch):
        """測試作業模式 - 建立新作業"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（選擇建立新作業）
            inputs = iter([
                "y",           # 建立新作業
                "作業一"       # 作業名稱
            ])

            call_count = [0]
            def mock_input(prompt):
                call_count[0] += 1
                if call_count[0] == 1:
                    return "y"       # 建立新作業
                elif call_count[0] == 2:
                    return "1"       # 類別：作業
                elif call_count[0] == 3:
                    return "作業一"  # 名稱
                elif call_count[0] == 4:
                    return "100"     # 滿分
                elif call_count[0] == 5:
                    return "1.0"     # 權重
                elif call_count[0] == 6:
                    return ""        # 截止日期
                elif call_count[0] == 7:
                    return ""        # 說明
                return ""

            monkeypatch.setattr('builtins.input', mock_input)

            system._assignment_mode()

            # 驗證作業已建立
            sql = "SELECT * FROM assignments WHERE name = ?"
            row = temp_db.fetchone(sql, ("作業一",))
            assert row is not None

    def test_record_assignment_scores_invalid_score(self, temp_db, monkeypatch, capsys):
        """測試記錄作業分數 - 無效分數"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 建立作業
            assignment = system.grade_service.create_assignment(
                class_id=1,
                name="測試作業",
                max_score=100.0
            )

            assignment_dict = {
                'id': assignment.id,
                'name': assignment.name,
                'max_score': assignment.max_score
            }

            # 模擬使用者輸入（超出範圍的分數）
            inputs = iter([
                "113213002",   # 學號
                "150",         # 超出範圍的分數
                ""             # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._record_assignment_scores(assignment_dict)

            captured = capsys.readouterr()
            assert "分數必須在" in captured.out

    def test_exam_mode_midterm(self, temp_db, monkeypatch):
        """測試期中考模式"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 先建立期中考
            exam = system.grade_service.create_exam(
                class_id=1,
                name="期中考",
                exam_type="midterm",
                max_score=100.0
            )

            # 模擬使用者輸入
            inputs = iter([
                "113213002",   # 學號
                "88",          # 分數
                "",            # 備註
                ""             # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._exam_mode("midterm")

            # 驗證成績已記錄
            sql = """
                SELECT score FROM exam_scores
                WHERE exam_id = ? AND student_id = ?
            """
            row = temp_db.fetchone(sql, (exam.id, 1))
            assert row is not None
            assert float(row['score']) == 88.0

    def test_exam_mode_accepts_score_with_updated_max_score(self, temp_db, monkeypatch):
        """測試期中考滿分調整後可接受 120 分制成績"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            system.class_service.update_semester_config(
                class_id=1,
                midterm_max_score=120.0
            )
            exam = system.grade_service.create_exam(
                class_id=1,
                name="期中考",
                exam_type="midterm",
            )

            inputs = iter([
                "113213002",
                "101",
                "",
                ""
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._exam_mode("midterm")

            row = temp_db.fetchone(
                "SELECT score FROM exam_scores WHERE exam_id = ? AND student_id = ?",
                (exam.id, 1)
            )
            assert row is not None
            assert float(row["score"]) == 101.0

    def test_exam_mode_no_exam(self, temp_db, monkeypatch, capsys):
        """測試考試模式 - 無考試時"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（不建立考試）
            inputs = iter(["n"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._exam_mode("final")

            captured = capsys.readouterr()
            assert "尚未建立期末考" in captured.out

    def test_create_exam(self, temp_db, monkeypatch):
        """測試建立考試"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "期中考試",    # 考試名稱
                "100",         # 滿分
                "2026-04-15",  # 考試日期
                "第一次期中考"  # 說明
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._create_exam("midterm")

            # 驗證考試已建立
            sql = "SELECT * FROM exams WHERE name = ?"
            row = temp_db.fetchone(sql, ("期中考試",))
            assert row is not None
            assert row['exam_type'] == "midterm"

    def test_create_exam_uses_class_default_max_score(self, temp_db, monkeypatch):
        """測試建立考試時會帶入班級預設滿分"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            system.class_service.update_semester_config(
                class_id=1,
                midterm_max_score=120.0
            )

            inputs = iter([
                "",             # 考試名稱（使用預設）
                "",             # 滿分（使用班級預設）
                "",             # 考試日期
                ""              # 說明
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._create_exam("midterm")

            row = temp_db.fetchone(
                "SELECT max_score FROM exams WHERE exam_type = ?",
                ("midterm",)
            )
            assert row is not None
            assert float(row["max_score"]) == 120.0

    def test_query_student_grade_not_found(self, temp_db, monkeypatch, capsys):
        """測試查詢學生成績 - 學生不存在"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter(["999999999"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._query_student_grade()

            captured = capsys.readouterr()
            assert "找不到學號" in captured.out

    def test_query_student_grade_with_all_scores(self, temp_db, monkeypatch, capsys):
        """測試查詢學生成績 - 包含所有類型成績"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 建立測試資料
            # 1. 課堂互動
            system.grade_service.add_daily_interaction(
                class_id=1, student_id=1, score=5.0, recorded_by=1
            )

            # 2. 作業
            assignment = system.grade_service.create_assignment(
                class_id=1, name="作業一", max_score=100.0
            )
            system.grade_service.record_assignment_score(
                assignment_id=assignment.id,
                student_id=1,
                score=90.0,
                recorded_by=1
            )

            # 3. 期中考
            midterm = system.grade_service.create_exam(
                class_id=1, name="期中考", exam_type="midterm", max_score=100.0
            )
            system.grade_service.record_exam_score(
                exam_id=midterm.id, student_id=1, score=85.0, recorded_by=1
            )

            # 4. 期末考
            final = system.grade_service.create_exam(
                class_id=1, name="期末考", exam_type="final", max_score=100.0
            )
            system.grade_service.record_exam_score(
                exam_id=final.id, student_id=1, score=92.0, recorded_by=1
            )

            # 模擬使用者輸入
            inputs = iter(["113213002"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._query_student_grade()

            captured = capsys.readouterr()
            assert "文鈺棼" in captured.out
            assert "5.0" in captured.out  # 課堂互動
            assert "90.00" in captured.out  # 作業平均
            assert "85.0" in captured.out  # 期中考
            assert "92.0" in captured.out  # 期末考

    def test_main_menu_flow(self, temp_db, monkeypatch):
        """測試主選單流程"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            with patch('grade_tui.console.close_db'):
                system = ConsoleGradeSystem()

                # 模擬使用者選擇離開
                inputs = iter(["0"])
                monkeypatch.setattr('builtins.input', lambda _: next(inputs))

                system.run()

                # 如果能正常執行到這裡，表示流程正常

    def test_main_menu_invalid_choice(self, temp_db, monkeypatch, capsys):
        """測試主選單 - 無效選擇"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            with patch('grade_tui.console.close_db'):
                system = ConsoleGradeSystem()

                # 模擬使用者輸入無效選項然後離開
                inputs = iter(["999", "0"])
                monkeypatch.setattr('builtins.input', lambda _: next(inputs))

                system.run()

                captured = capsys.readouterr()
                assert "無效的選擇" in captured.out


    def test_main_menu_all_options(self, temp_db, monkeypatch):
        """測試主選單所有選項"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            with patch('grade_tui.console.close_db'):
                system = ConsoleGradeSystem()

                # 建立測試資料
                system.grade_service.create_assignment(
                    class_id=1, name="作業一", max_score=100.0
                )
                system.grade_service.create_exam(
                    class_id=1, name="期中考", exam_type="midterm", max_score=100.0
                )

                # 模擬使用者依序選擇每個功能後離開
                inputs = iter([
                    "1", "",          # 課堂互動（直接離開）
                    "2", "0",         # 作業（選擇建立新作業但取消）
                    "3", "113213002", "80", "", "",  # 期中考
                    "4", "n",         # 期末考（不建立）
                    "5", "113213002", # 查詢成績
                    "6", "", "", "", "", "", "",  # 權重設定（六類別全部跳過）
                    "0"               # 離開
                ])
                monkeypatch.setattr('builtins.input', lambda _: next(inputs))

                system.run()

    def test_assignment_mode_with_existing_assignments(self, temp_db, monkeypatch):
        """測試作業模式 - 已有作業時選擇建立新作業"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 先建立一個作業
            system.grade_service.create_assignment(
                class_id=1, name="作業一", max_score=100.0
            )

            # 模擬使用者輸入（選擇建立新作業）
            call_count = [0]
            def mock_input(prompt):
                call_count[0] += 1
                if call_count[0] == 1:
                    return "0"  # 選擇建立新作業
                elif call_count[0] == 2:
                    return "1"  # 類別：作業
                elif call_count[0] == 3:
                    return "作業二"  # 名稱
                elif call_count[0] == 4:
                    return ""  # 滿分（使用預設）
                elif call_count[0] == 5:
                    return ""  # 權重（使用預設）
                elif call_count[0] == 6:
                    return ""  # 截止日期（跳過）
                elif call_count[0] == 7:
                    return ""  # 說明（跳過）
                return ""

            monkeypatch.setattr('builtins.input', mock_input)

            system._assignment_mode()

            # 驗證新作業已建立
            sql = "SELECT * FROM assignments WHERE name = ?"
            row = temp_db.fetchone(sql, ("作業二",))
            assert row is not None

    def test_create_assignment_empty_name(self, temp_db, monkeypatch, capsys):
        """測試建立作業 - 名稱為空"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入空名稱
            inputs = iter(["1", ""])  # 類別：作業；空名稱
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._create_assignment()

            captured = capsys.readouterr()
            assert "名稱不可為空" in captured.out

    def test_create_assignment_invalid_date(self, temp_db, monkeypatch, capsys):
        """測試建立作業 - 無效日期格式"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "1",            # 類別：作業
                "作業三",       # 名稱
                "",             # 滿分
                "",             # 權重
                "invalid-date", # 無效日期
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._create_assignment()

            captured = capsys.readouterr()
            assert "無效的日期格式" in captured.out

    def test_record_assignment_scores_empty_score(self, temp_db, monkeypatch, capsys):
        """測試記錄作業分數 - 分數為空"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            assignment = system.grade_service.create_assignment(
                class_id=1, name="測試作業", max_score=100.0
            )

            assignment_dict = {
                'id': assignment.id,
                'name': assignment.name,
                'max_score': assignment.max_score
            }

            # 模擬使用者輸入空分數
            inputs = iter([
                "113213002",  # 學號
                "",           # 空分數
                ""            # 離開
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._record_assignment_scores(assignment_dict)

            captured = capsys.readouterr()
            assert "分數不可為空" in captured.out

    def test_exam_mode_create_new(self, temp_db, monkeypatch):
        """測試考試模式 - 建立新考試"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入（建立考試）
            call_count = [0]
            def mock_input(prompt):
                call_count[0] += 1
                if call_count[0] == 1:
                    return "y"  # 確認建立
                elif call_count[0] == 2:
                    return ""  # 名稱（使用預設）
                elif call_count[0] == 3:
                    return ""  # 滿分（使用預設）
                elif call_count[0] == 4:
                    return ""  # 日期（跳過）
                elif call_count[0] == 5:
                    return ""  # 說明（跳過）
                return ""

            monkeypatch.setattr('builtins.input', mock_input)

            system._exam_mode("midterm")

            # 驗證考試已建立
            sql = "SELECT * FROM exams WHERE exam_type = ?"
            row = temp_db.fetchone(sql, ("midterm",))
            assert row is not None

    def test_create_exam_invalid_date(self, temp_db, monkeypatch, capsys):
        """測試建立考試 - 無效日期格式"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入
            inputs = iter([
                "",             # 名稱（使用預設）
                "",             # 滿分（使用預設）
                "not-a-date",   # 無效日期
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._create_exam("final")

            captured = capsys.readouterr()
            assert "無效的日期格式" in captured.out

    def test_query_student_grade_empty_input(self, temp_db, monkeypatch):
        """測試查詢學生成績 - 輸入為空"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者直接按 Enter
            inputs = iter([""])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._query_student_grade()
            # 應該直接返回，不會有錯誤

    def test_set_weights_no_changes(self, temp_db, monkeypatch, capsys):
        """測試設定權重 - 不修改任何權重"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者全部跳過（六類別）
            inputs = iter(["", "", "", "", "", ""])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._set_weights()

            captured = capsys.readouterr()
            assert "未修改任何權重" in captured.out

    def test_set_weights_invalid_input(self, temp_db, monkeypatch, capsys):
        """測試設定權重 - 無效的權重值"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 模擬使用者輸入無效權重
            inputs = iter([
                "abc",  # 無效的權重值
            ])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._set_weights()

            captured = capsys.readouterr()
            assert "無效的權重值" in captured.out

    def test_set_excel_export_path_upserts_missing_setting_row(
        self,
        temp_db,
        monkeypatch,
        tmp_path
    ):
        """測試缺少 setting row 時仍可正確寫入匯出路徑"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            temp_db.execute("DELETE FROM settings WHERE key = 'excel_export_path'")

            target_path = tmp_path / "custom_export.xlsx"
            inputs = iter([str(target_path)])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._set_excel_export_path()

            row = temp_db.fetchone(
                "SELECT value FROM settings WHERE key = 'excel_export_path'"
            )
            assert row is not None
            assert row["value"] == str(target_path.resolve())

    def test_sync_grades_to_excel_uses_saved_path_after_setting(
        self,
        temp_db,
        monkeypatch,
        tmp_path,
        capsys
    ):
        """測試設定匯出路徑後，option 7 不會再顯示尚未設定"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            temp_db.execute("DELETE FROM settings WHERE key = 'excel_export_path'")

            saved_path = tmp_path / "saved_export.xlsx"
            inputs = iter([str(saved_path)])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))
            system._set_excel_export_path()

            create_excel_mock = Mock(
                return_value={
                    "exported_count": 1,
                    "dates_count": 0,
                    "assignments_count": 0,
                    "excel_path": saved_path.resolve(),
                }
            )
            monkeypatch.setattr(system.excel_service, "create_grade_excel", create_excel_mock)

            sync_inputs = iter(["1", "", "y"])
            monkeypatch.setattr('builtins.input', lambda _: next(sync_inputs))
            system._sync_grades_to_excel()

            captured = capsys.readouterr()
            assert "尚未設定匯出路徑" not in captured.out
            assert str(saved_path.resolve()) in captured.out
            create_excel_mock.assert_called_once_with(
                class_id=1,
                excel_path=saved_path.resolve()
            )

    def test_sync_grades_template_mode_exports_to_existing_file(
        self,
        temp_db,
        monkeypatch,
        tmp_path,
        capsys
    ):
        """測試選單 7 模式 2：寫回既有學校範本（依學號比對，自動備份）"""
        import openpyxl

        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # 建立既有的學校範本（學號在 B 欄、第 11 列起）
            template_path = tmp_path / "school_template.xlsx"
            workbook = openpyxl.Workbook()
            sheet = workbook.active
            sheet.cell(11, 2, "113213002")  # B 欄學號
            sheet.cell(11, 3, "文鈺棼")
            workbook.save(template_path)
            workbook.close()

            # 記錄一筆平時成績
            system.grade_service.add_daily_interaction(
                class_id=1, student_id=1, score=5.0, recorded_by=1
            )

            sync_inputs = iter(["2", str(template_path), "y"])
            monkeypatch.setattr('builtins.input', lambda _: next(sync_inputs))
            system._sync_grades_to_excel()

            captured = capsys.readouterr()
            assert "成功寫回: 1 名學生" in captured.out
            assert "跳過（範本中無對應學號）: 0 名" in captured.out
            assert "_backup_" in captured.out  # 顯示備份檔路徑

            # 驗證成績已寫入 V 欄（平時成績）
            workbook = openpyxl.load_workbook(template_path)
            sheet = workbook.active
            assert sheet.cell(11, 22).value == 5.0
            workbook.close()

            # 驗證備份檔確實存在
            backups = list(tmp_path.glob("school_template_backup_*.xlsx"))
            assert len(backups) == 1

    def test_sync_grades_template_mode_file_not_found(
        self,
        temp_db,
        monkeypatch,
        tmp_path,
        capsys
    ):
        """測試選單 7 模式 2：範本檔案不存在時給出友善訊息"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            missing_path = tmp_path / "not_there.xlsx"
            sync_inputs = iter(["2", str(missing_path)])
            monkeypatch.setattr('builtins.input', lambda _: next(sync_inputs))
            system._sync_grades_to_excel()

            captured = capsys.readouterr()
            assert "找不到檔案" in captured.out
            assert not missing_path.exists()

    def test_set_exam_max_score_updates_class_and_latest_exam(self, temp_db, monkeypatch):
        """測試設定考試滿分時會同步更新班級與最新考試"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()
            system.grade_service.create_exam(
                class_id=1,
                name="期中考",
                exam_type="midterm",
                max_score=100.0
            )

            inputs = iter(["120"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._set_exam_max_score("midterm")

            class_row = temp_db.fetchone(
                "SELECT midterm_max_score FROM classes WHERE id = 1"
            )
            exam_row = temp_db.fetchone(
                """
                SELECT max_score
                FROM exams
                WHERE class_id = 1 AND exam_type = 'midterm'
                ORDER BY created_at DESC, id DESC
                LIMIT 1
                """
            )
            assert float(class_row["midterm_max_score"]) == 120.0
            assert float(exam_row["max_score"]) == 120.0


if __name__ == "__main__":
    pytest.main([__file__, "-v"])

    # ========== 選單 13：成績通知信 ==========

    def test_email_mode_menu_exit(self, temp_db, monkeypatch):
        """選單 13 進入後可直接返回，不影響主迴圈"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            inputs = iter(["0"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))
            system._email_mode()  # 不應拋出例外

    def test_email_settings_flow_writes_to_db(self, temp_db, monkeypatch, capsys):
        """設定郵件參數：輸入值寫入 settings，留空保留"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            # host 留空 / port 留空 / user 輸入 / domain 輸入 / prefix 留空
            inputs = iter(["", "", "ta@ncnu.edu.tw", "example.edu.tw", ""])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))
            system._email_settings()

            settings = system.email_service.get_settings()
            assert settings["email_smtp_user"] == "ta@ncnu.edu.tw"
            assert settings["email_domain"] == "example.edu.tw"
            assert settings["email_smtp_host"] == "smtp.ncnu.edu.tw"  # 未改

            captured = capsys.readouterr()
            assert "已更新 2 項設定" in captured.out
            assert "s113213002@example.edu.tw" not in captured.out  # 範例用固定學號
            assert "@example.edu.tw" in captured.out

    def test_email_send_all_requires_yes(self, temp_db, monkeypatch, capsys):
        """正式寄送：非 yes 不寄、不要求帳密"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            send_mock = Mock()
            monkeypatch.setattr(system.email_service, "send_emails", send_mock)
            inputs = iter(["n"])
            monkeypatch.setattr('builtins.input', lambda _: next(inputs))

            system._email_send_all()

            send_mock.assert_not_called()
            assert "已取消" in capsys.readouterr().out

    def test_email_view_log_shows_entries(self, temp_db, monkeypatch, capsys):
        """查看寄送記錄：顯示學號與狀態"""
        with patch('grade_tui.console.get_db', return_value=temp_db):
            system = ConsoleGradeSystem()

            system.email_service.log_send(
                1, "113213002", "s113213002@ncnu.edu.tw", "sent"
            )
            system.email_service.log_send(
                1, "113213099", "s113213099@ncnu.edu.tw", "failed", "mailbox full"
            )

            monkeypatch.setattr('builtins.input', lambda _: "")
            system._email_view_log()

            output = capsys.readouterr().out
            assert "113213002" in output
            assert "✓ 成功" in output
            assert "113213099" in output
            assert "mailbox full" in output
