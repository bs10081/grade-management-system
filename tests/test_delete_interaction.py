"""
課堂互動加分記錄刪除測試

涵蓋：
- 服務層刪除記錄（成功、不存在、學期鎖定）
- 選單 8 → 週次明細的編號刪除流程（含稽核日誌）
"""
import json
from datetime import date
from unittest.mock import patch

import pytest

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.grade import GradeService, SemesterLockedError


@pytest.fixture
def db(tmp_path):
    """測試用資料庫（一班兩位學生，學期自 2026-03-02 開始）"""
    db = DatabaseConnection(tmp_path / "test_delete_interaction.db")
    db.initialize_schema()

    db.execute(
        "INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
        ("teacher", "教師", "teacher")
    )
    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
        ("測試班級", 2026, 2, 1)
    )
    db.execute(
        "UPDATE classes SET semester_start_date = '2026-03-02', total_weeks = 16 WHERE id = 1"
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213001", "甲生", "資管系2")
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213002", "乙生", "資管系2")
    )
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 1)")
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 2)")

    yield db
    db.close()


@pytest.fixture
def grade_service(db):
    return GradeService(db)


# ========== 服務層 ==========

def test_delete_daily_interaction_removes_record(grade_service):
    """刪除後記錄消失、互動總分同步歸零"""
    interaction = grade_service.add_daily_interaction(1, 1, 10.0, 1, date(2026, 3, 3))
    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(10.0)

    assert grade_service.delete_daily_interaction(interaction.id) is True
    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(0.0)


def test_delete_daily_interaction_only_targets_one_record(grade_service):
    """刪除指定記錄不影響其他記錄"""
    wrong = grade_service.add_daily_interaction(1, 1, 10.0, 1, date(2026, 3, 3))
    grade_service.add_daily_interaction(1, 1, 1.0, 1, date(2026, 3, 3))

    grade_service.delete_daily_interaction(wrong.id)
    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(1.0)


def test_delete_nonexistent_interaction_returns_false(grade_service):
    assert grade_service.delete_daily_interaction(999) is False


def test_delete_blocked_when_semester_locked(db, grade_service):
    """學期結算鎖定後不可刪除，記錄保持原樣"""
    interaction = grade_service.add_daily_interaction(1, 1, 10.0, 1, date(2026, 3, 3))
    db.execute("UPDATE classes SET is_locked = 1 WHERE id = 1")

    with pytest.raises(SemesterLockedError):
        grade_service.delete_daily_interaction(interaction.id)

    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(10.0)


# ========== 選單 8 → 週次明細刪除流程 ==========

def _run_show_week_interactions(db, monkeypatch, inputs):
    """以指定輸入序列執行 _show_week_interactions(1)"""
    from grade_tui.console import ConsoleGradeSystem

    input_iter = iter(inputs)
    monkeypatch.setattr("builtins.input", lambda *args: next(input_iter))

    with patch("grade_tui.console.get_db", return_value=db):
        system = ConsoleGradeSystem()
        system._show_week_interactions(1)


def test_console_delete_interaction_flow(db, grade_service, monkeypatch, capsys):
    """輸入編號 + 確認 → 記錄刪除並寫入 DELETE 稽核日誌"""
    interaction = grade_service.add_daily_interaction(1, 1, 10.0, 1, date(2026, 3, 3))

    # 編號 1 → 確認 y → 列表變空後按 Enter 返回
    _run_show_week_interactions(db, monkeypatch, ["1", "y", ""])

    output = capsys.readouterr().out
    assert "已刪除" in output
    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(0.0)

    log_row = db.fetchone(
        """
        SELECT * FROM audit_log
        WHERE table_name = 'daily_interactions' AND action = 'DELETE'
        """
    )
    assert log_row is not None
    assert log_row["record_id"] == interaction.id
    old_value = json.loads(log_row["old_value"])
    assert old_value["score"] == 10.0
    assert old_value["date"] == "2026-03-03"


def test_console_delete_cancelled_keeps_record(db, grade_service, monkeypatch, capsys):
    """確認時回答 N → 不刪除、不寫稽核日誌"""
    grade_service.add_daily_interaction(1, 1, 10.0, 1, date(2026, 3, 3))

    # 編號 1 → 取消 n → 按 Enter 返回
    _run_show_week_interactions(db, monkeypatch, ["1", "n", ""])

    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(10.0)
    log_row = db.fetchone(
        "SELECT * FROM audit_log WHERE table_name = 'daily_interactions' AND action = 'DELETE'"
    )
    assert log_row is None


def test_console_invalid_index_rejected(db, grade_service, monkeypatch, capsys):
    """輸入超出範圍或非數字的編號 → 顯示錯誤且不刪除"""
    grade_service.add_daily_interaction(1, 1, 10.0, 1, date(2026, 3, 3))

    # 超出範圍 5 → 非數字 abc → 按 Enter 返回
    _run_show_week_interactions(db, monkeypatch, ["5", "abc", ""])

    output = capsys.readouterr().out
    assert "無效的編號" in output
    assert grade_service.get_student_interaction_score(1, 1) == pytest.approx(10.0)
