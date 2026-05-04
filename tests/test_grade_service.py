"""
測試成績服務
"""
import pytest
from datetime import date

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.student import StudentService
from grade_tui.services.grade import GradeService


@pytest.fixture
def db(tmp_path):
    """測試用資料庫"""
    db_path = tmp_path / "test_grades.db"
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


def test_add_daily_interaction_requires_enrollment(grade_service, db):
    """測試未選課學生不能新增課堂互動"""
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213099", "未選課學生", "資管系2")
    )

    with pytest.raises(ValueError, match="not enrolled"):
        grade_service.add_daily_interaction(1, 2, 1.0, 1)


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


def test_record_assignment_score_requires_assignment(grade_service):
    """測試記錄不存在的作業會失敗"""
    with pytest.raises(ValueError, match="Assignment 999 does not exist"):
        grade_service.record_assignment_score(999, 1, 85.0, 1)


def test_record_assignment_score_requires_enrollment(grade_service, db):
    """測試未選課學生不能記錄作業分數"""
    assignment = grade_service.create_assignment(1, "作業一", 100.0)
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213099", "未選課學生", "資管系2")
    )

    with pytest.raises(ValueError, match="not enrolled"):
        grade_service.record_assignment_score(assignment.id, 2, 85.0, 1)


def test_create_exam(grade_service):
    """測試建立考試"""
    exam = grade_service.create_exam(
        class_id=1,
        name="期中考",
        exam_type="midterm",
        max_score=100.0,
        description="測試期中考"
    )

    assert exam.class_id == 1
    assert exam.name == "期中考"
    assert exam.exam_type == "midterm"
    assert exam.max_score == 100.0


def test_create_exam_uses_class_default_max_score(grade_service, db):
    """測試建立考試時可帶入班級預設滿分"""
    db.execute(
        """
        UPDATE classes
        SET midterm_max_score = ?, final_max_score = ?
        WHERE id = ?
        """,
        (120.0, 110.0, 1)
    )

    exam = grade_service.create_exam(
        class_id=1,
        name="期中考",
        exam_type="midterm",
    )

    assert exam.max_score == 120.0


def test_create_exam_rejects_duplicate_exam_type(grade_service):
    """測試同班同類型考試不可重複建立"""
    grade_service.create_exam(1, "期中考", "midterm", 100.0)

    with pytest.raises(ValueError, match="already exists"):
        grade_service.create_exam(1, "補考期中考", "midterm", 100.0)


def test_record_exam_score(grade_service):
    """測試記錄考試分數"""
    # 建立考試
    exam = grade_service.create_exam(1, "期中考", "midterm", 100.0)

    # 記錄分數
    score = grade_service.record_exam_score(
        exam_id=exam.id,
        student_id=1,
        score=88.0,
        recorded_by=1,
        note="表現良好"
    )

    assert score.exam_id == exam.id
    assert score.student_id == 1
    assert score.score == 88.0
    assert score.note == "表現良好"


def test_record_exam_score_rejects_score_above_exam_max(grade_service):
    """測試考試分數不可超過考試滿分"""
    exam = grade_service.create_exam(1, "期中考", "midterm", 120.0)

    with pytest.raises(ValueError, match="Score must be between 0 and 120.0"):
        grade_service.record_exam_score(exam.id, 1, 121.0, 1)


def test_record_exam_score_requires_exam(grade_service):
    """測試記錄不存在的考試會失敗"""
    with pytest.raises(ValueError, match="Exam 999 does not exist"):
        grade_service.record_exam_score(999, 1, 88.0, 1)


def test_record_exam_score_requires_enrollment(grade_service, db):
    """測試未選課學生不能記錄考試分數"""
    exam = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213099", "未選課學生", "資管系2")
    )

    with pytest.raises(ValueError, match="not enrolled"):
        grade_service.record_exam_score(exam.id, 2, 88.0, 1)


def test_get_student_exam_score(grade_service):
    """測試取得學生考試成績"""
    # 建立期中考和期末考
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    final = grade_service.create_exam(1, "期末考", "final", 100.0)

    # 記錄期中考分數
    grade_service.record_exam_score(midterm.id, 1, 85.0, 1)
    # 記錄期末考分數
    grade_service.record_exam_score(final.id, 1, 90.0, 1)

    # 查詢期中考成績
    midterm_score = grade_service.get_student_exam_score(1, 1, "midterm")
    assert midterm_score == 85.0

    # 查詢期末考成績
    final_score = grade_service.get_student_exam_score(1, 1, "final")
    assert final_score == 90.0


def test_get_student_exam_result_returns_score_and_max_score(grade_service):
    """測試取得考試成績時會帶回滿分資訊"""
    exam = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(exam.id, 1, 101.0, 1)

    result = grade_service.get_student_exam_result(1, 1, "midterm")

    assert result is not None
    assert result.score == 101.0
    assert result.max_score == 120.0
    assert round(result.percentage_score(), 2) == 84.17


def test_get_student_exam_score_not_found(grade_service):
    """測試取得不存在的考試成績"""
    # 建立考試但不記錄分數
    grade_service.create_exam(1, "期中考", "midterm", 100.0)

    # 查詢不存在的成績
    score = grade_service.get_student_exam_score(1, 1, "midterm")
    assert score is None


def test_get_student_exam_score_uses_latest_duplicate_exam(grade_service, db):
    """測試歷史重複考試資料會穩定取最新一筆"""
    db.execute(
        """
        INSERT INTO exams (class_id, name, exam_type, max_score, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (1, "舊期中考", "midterm", 100.0, "2026-03-01 10:00:00")
    )
    older_exam_id = db.fetchone("SELECT last_insert_rowid() AS id")["id"]
    db.execute(
        """
        INSERT INTO exams (class_id, name, exam_type, max_score, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (1, "新期中考", "midterm", 100.0, "2026-03-10 10:00:00")
    )
    newer_exam_id = db.fetchone("SELECT last_insert_rowid() AS id")["id"]

    db.execute(
        """
        INSERT INTO exam_scores (exam_id, student_id, score, recorded_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (older_exam_id, 1, 70.0, 1, "2026-03-01 10:00:00")
    )
    db.execute(
        """
        INSERT INTO exam_scores (exam_id, student_id, score, recorded_by, updated_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (newer_exam_id, 1, 95.0, 1, "2026-03-10 10:00:00")
    )

    score = grade_service.get_student_exam_score(1, 1, "midterm")
    assert score == 95.0
