"""
測試成績服務
"""
import pytest
from datetime import date
from pathlib import Path

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.student import StudentService
from grade_tui.services.grade import GradeService


@pytest.fixture
def db():
    """測試用資料庫"""
    db_path = Path("test_grades.db")
    if db_path.exists():
        db_path.unlink()

    db = DatabaseConnection(db_path)
    db.initialize_schema()

    # 建立測試資料
    # 使用者
    db.execute(
        "INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
        ("teacher", "教師", "teacher")
    )

    # 班級
    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
        ("測試班級", 2026, 2, 1)
    )

    # 學生
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213001", "測試學生", "資管系2")
    )

    # 班級-學生關聯
    db.execute(
        "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)",
        (1, 1)
    )

    yield db

    db.close()
    if db_path.exists():
        db_path.unlink()


@pytest.fixture
def grade_service(db):
    """成績服務實例"""
    return GradeService(db)


def test_add_daily_interaction(grade_service):
    """測試新增課堂互動"""
    interaction = grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=1.0,
        recorded_by=1,
        note="積極發言"
    )

    assert interaction.class_id == 1
    assert interaction.student_id == 1
    assert interaction.score == 1.0
    assert interaction.note == "積極發言"
    assert interaction.date == date.today()


def test_get_student_interaction_score(grade_service):
    """測試取得學生互動總分"""
    # 新增多筆互動記錄
    grade_service.add_daily_interaction(1, 1, 1.0, 1)
    grade_service.add_daily_interaction(1, 1, 2.0, 1)
    grade_service.add_daily_interaction(1, 1, 1.5, 1)

    # 查詢總分
    total = grade_service.get_student_interaction_score(1, 1)

    assert total == 4.5


def test_set_and_get_grade_weights(grade_service):
    """測試設定和取得權重"""
    # 設定權重
    grade_service.set_grade_weight(1, "interaction", 10.0)
    grade_service.set_grade_weight(1, "assignment", 30.0)
    grade_service.set_grade_weight(1, "midterm", 30.0)
    grade_service.set_grade_weight(1, "final", 30.0)

    # 取得權重
    weights = grade_service.get_class_weights(1)

    assert weights["interaction"] == 10.0
    assert weights["assignment"] == 30.0
    assert weights["midterm"] == 30.0
    assert weights["final"] == 30.0
    assert sum(weights.values()) == 100.0


def test_create_assignment(grade_service):
    """測試建立作業"""
    assignment = grade_service.create_assignment(
        class_id=1,
        name="作業一",
        max_score=100.0,
        weight=1.0,
        description="測試作業"
    )

    assert assignment.class_id == 1
    assert assignment.name == "作業一"
    assert assignment.max_score == 100.0
    assert assignment.weight == 1.0


def test_record_assignment_score(grade_service):
    """測試記錄作業分數"""
    # 建立作業
    assignment = grade_service.create_assignment(1, "作業一", 100.0)

    # 記錄分數
    score = grade_service.record_assignment_score(
        assignment_id=assignment.id,
        student_id=1,
        score=85.0,
        recorded_by=1,
        note="完成度高"
    )

    assert score.assignment_id == assignment.id
    assert score.student_id == 1
    assert score.score == 85.0
    assert score.note == "完成度高"


def test_record_assignment_score_update(grade_service):
    """測試更新作業分數"""
    # 建立作業
    assignment = grade_service.create_assignment(1, "作業一", 100.0)

    # 第一次記錄
    grade_service.record_assignment_score(assignment.id, 1, 80.0, 1)

    # 更新分數
    updated = grade_service.record_assignment_score(assignment.id, 1, 90.0, 1)

    assert updated.score == 90.0
