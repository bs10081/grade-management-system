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


def test_get_student_grade_summary(setup):
    """get_student_grade_summary 應組裝完整摘要，並可接續 with_total 計算總分。

    同時守護「11. 班級統計」所依賴的服務方法——此方法過去並不存在，
    導致該選單一進入就丟出 AttributeError。
    """
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]
    student_id = setup["student_id"]
    user_id = setup["user_id"]

    grade_service.add_daily_interaction(
        class_id, student_id, 5.0, user_id, interaction_date=date(2026, 3, 3)
    )
    assignment = grade_service.create_assignment(class_id, "作業一", 100.0)
    grade_service.record_assignment_score(assignment.id, student_id, 80.0, user_id)
    midterm = grade_service.create_exam(class_id, "期中考", "midterm", max_score=100.0)
    grade_service.record_exam_score(midterm.id, student_id, 70.0, user_id)
    final = grade_service.create_exam(class_id, "期末考", "final", max_score=100.0)
    grade_service.record_exam_score(final.id, student_id, 90.0, user_id)

    summary = grade_service.get_student_grade_summary(class_id, student_id)

    assert summary is not None
    assert summary.student.id == student_id
    assert summary.interaction_score == 5.0
    assert summary.assignment_score == 80.0
    # 摘要保存原始分數；正規化由 with_total 處理
    assert summary.midterm_score == 70.0
    assert summary.final_score == 90.0
    assert summary.total_score is None

    weights = grade_service.get_class_weights(class_id)
    with_total = summary.with_total(
        weights, midterm_max_score=100.0, final_max_score=100.0
    )
    # interaction 5×0.10 + assignment 80×0.30 + midterm 70×0.30 + final 90×0.30
    # = 0.5 + 24 + 21 + 27 = 72.5；權重總和 100 → 72.5
    assert with_total.total_score == pytest.approx(72.5)


def test_get_student_grade_summary_missing_student(setup):
    """查無此學生時回傳 None，而非丟出例外。"""
    grade_service = setup["grade_service"]
    class_id = setup["class_id"]

    assert grade_service.get_student_grade_summary(class_id, 999999) is None
