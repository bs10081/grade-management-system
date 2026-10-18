"""
學期結算鎖（semester lock）寫入防線測試

AGENTS.md 契約：每個成績寫入路徑都必須先呼叫 _ensure_semester_unlocked。
此檔鎖定過去漏掉防線的四條路徑（建立作業／建立考試／設定權重／刪除出缺席），
以及互動加分的未來日期防線。
"""
from datetime import date, timedelta

import pytest

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.grade import GradeService, SemesterLockedError


@pytest.fixture
def db(tmp_path):
    """測試用資料庫（一班一位學生，學期自 2026-03-02 開始）"""
    db = DatabaseConnection(tmp_path / "test_lock_gates.db")
    db.initialize_schema()

    db.execute(
        "INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
        ("teacher", "教師", "teacher"),
    )
    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
        ("測試班級", 2026, 2, 1),
    )
    db.execute(
        "UPDATE classes SET semester_start_date = '2026-03-02', total_weeks = 16 WHERE id = 1"
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213001", "甲生", "資管系2"),
    )
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 1)")

    yield db
    db.close()


@pytest.fixture
def grade_service(db):
    return GradeService(db)


def _lock(db):
    db.execute("UPDATE classes SET is_locked = 1 WHERE id = 1")


# ========== 建立作業 / 學習單 ==========

def test_create_assignment_blocked_when_locked(grade_service, db):
    _lock(db)
    with pytest.raises(SemesterLockedError):
        grade_service.create_assignment(1, ".locked", max_score=100.0)


def test_create_assignment_allowed_when_unlocked(grade_service):
    assignment = grade_service.create_assignment(1, "HW1", max_score=100.0)
    assert assignment.id is not None


# ========== 建立考試 ==========

def test_create_exam_blocked_when_locked(grade_service, db):
    _lock(db)
    with pytest.raises(SemesterLockedError):
        grade_service.create_exam(1, "期中考", "midterm", 100.0)


def test_create_exam_allowed_when_unlocked(grade_service):
    exam = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    assert exam.exam_type == "midterm"


# ========== 設定權重 ==========

def test_set_grade_weight_blocked_when_locked(grade_service, db):
    _lock(db)
    with pytest.raises(SemesterLockedError):
        grade_service.set_grade_weight(1, "interaction", 10.0)


def test_set_grade_weight_allowed_when_unlocked(grade_service):
    gw = grade_service.set_grade_weight(1, "interaction", 10.0)
    assert gw.weight == pytest.approx(10.0)


# ========== 刪除出缺席 ==========

def test_delete_attendance_blocked_when_locked(grade_service, db):
    record = grade_service.add_attendance_record(
        1, 1, date(2026, 3, 3), "absent", 1
    )
    _lock(db)
    with pytest.raises(SemesterLockedError):
        grade_service.delete_attendance_record(record.id)

    # 記錄保持原樣
    row = db.fetchone("SELECT 1 FROM attendance_records WHERE id = ?", (record.id,))
    assert row is not None


def test_delete_attendance_allowed_when_unlocked(grade_service):
    record = grade_service.add_attendance_record(
        1, 1, date(2026, 3, 3), "absent", 1
    )
    assert grade_service.delete_attendance_record(record.id) is True


def test_delete_nonexistent_attendance_returns_false(grade_service):
    assert grade_service.delete_attendance_record(999) is False


# ========== 互動加分：未來日期防線 ==========

def test_add_interaction_rejects_future_date(grade_service):
    future = date.today() + timedelta(days=3)
    with pytest.raises(ValueError):
        grade_service.add_daily_interaction(1, 1, 1.0, 1, future)


def test_add_interaction_allows_today(grade_service):
    interaction = grade_service.add_daily_interaction(1, 1, 1.0, 1)
    assert interaction.score == pytest.approx(1.0)
