"""測試更新後的 test_grade_service.py"""
import pytest
from datetime import date
from src.grade_tui.database.connection import get_db
from src.grade_tui.services.grade import GradeService
from src.grade_tui.services.student import StudentService
from src.grade_tui.services.export import initialize_default_data


@pytest.fixture
def setup():
    """設定測試環境"""
    db = get_db()
    grade_service = GradeService(db)
    student_service = StudentService(db)

    # 初始化預設資料
    user, cls = initialize_default_data(db)

    return {
        "db": db,
        "grade_service": grade_service,
        "student_service": student_service,
        "class_id": cls.id,
        "user_id": user.id
    }


def test_get_interaction_dates(setup):
    """測試取得互動日期列表"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]

    dates = grade_service.get_interaction_dates(class_id)

    assert isinstance(dates, list)
    for d in dates:
        assert isinstance(d, date)


def test_get_student_daily_interactions(setup):
    """測試取得學生每日互動分數"""
    grade_service = setup["grade_service"]
    student_service = setup["student_service"]
    class_id = setup["class_id"]

    # 取得第一個學生
    students = student_service.get_class_students(class_id)
    if not students:
        pytest.skip("沒有學生資料")

    student = students[0]
    daily_interactions = grade_service.get_student_daily_interactions(class_id, student.id)

    assert isinstance(daily_interactions, dict)
    for d, score in daily_interactions.items():
        assert isinstance(d, date)
        assert isinstance(score, float)


def test_get_class_assignments(setup):
    """測試取得班級所有作業"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]

    assignments = grade_service.get_class_assignments(class_id)

    assert isinstance(assignments, list)
    for assignment in assignments:
        assert hasattr(assignment, "name")
        assert hasattr(assignment, "max_score")


def test_get_student_assignment_scores(setup):
    """測試取得學生所有作業成績"""
    grade_service = setup["grade_service"]
    student_service = setup["student_service"]
    class_id = setup["class_id"]

    # 取得第一個學生
    students = student_service.get_class_students(class_id)
    if not students:
        pytest.skip("沒有學生資料")

    student = students[0]
    assignment_scores = grade_service.get_student_assignment_scores(class_id, student.id)

    assert isinstance(assignment_scores, dict)
    for name, score in assignment_scores.items():
        assert isinstance(name, str)
        assert score is None or isinstance(score, float)
