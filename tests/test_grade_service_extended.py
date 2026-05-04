"""補充測試 GradeService 的查詢路徑。"""
from datetime import date

import pytest

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.export import initialize_default_data
from grade_tui.services.grade import GradeService
from grade_tui.services.student import StudentService


@pytest.fixture
def setup(tmp_path):
    """建立 hermetic 測試環境。"""
    db = DatabaseConnection(tmp_path / "grade_service_extended.db")
    db.initialize_schema()

    user, cls = initialize_default_data(db)
    student_service = StudentService(db)
    student = student_service.create_student("113213001", "測試學生", "資管系2")
    student_service.add_student_to_class(cls.id, student.id)

    yield {
        "db": db,
        "grade_service": GradeService(db),
        "student_service": student_service,
        "class_id": cls.id,
        "user_id": user.id,
        "student_id": student.id,
    }

    db.close()


def test_get_interaction_dates(setup):
    """測試取得互動日期列表"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]
    student_id = setup["student_id"]
    user_id = setup["user_id"]

    grade_service.add_daily_interaction(
        class_id,
        student_id,
        1.0,
        user_id,
        interaction_date=date(2026, 3, 3),
    )

    dates = grade_service.get_interaction_dates(class_id)

    assert isinstance(dates, list)
    assert dates == [date(2026, 3, 3)]


def test_get_student_daily_interactions(setup):
    """測試取得學生每日互動分數"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]
    student_id = setup["student_id"]
    user_id = setup["user_id"]

    grade_service.add_daily_interaction(
        class_id,
        student_id,
        2.5,
        user_id,
        interaction_date=date(2026, 3, 10),
    )

    daily_interactions = grade_service.get_student_daily_interactions(class_id, student_id)

    assert isinstance(daily_interactions, dict)
    assert daily_interactions == {date(2026, 3, 10): 2.5}


def test_get_class_assignments(setup):
    """測試取得班級所有作業"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]

    grade_service.create_assignment(class_id, "作業一", 100.0)
    assignments = grade_service.get_class_assignments(class_id)

    assert isinstance(assignments, list)
    assert len(assignments) == 1
    assert assignments[0].name == "作業一"
    assert assignments[0].max_score == 100.0


def test_get_student_assignment_scores(setup):
    """測試取得學生所有作業成績"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]
    student_id = setup["student_id"]
    user_id = setup["user_id"]

    assignment = grade_service.create_assignment(class_id, "作業一", 100.0)
    grade_service.record_assignment_score(assignment.id, student_id, 88.0, user_id)

    assignment_scores = grade_service.get_student_assignment_scores(class_id, student_id)

    assert isinstance(assignment_scores, dict)
    assert assignment_scores == {"作業一": 88.0}
