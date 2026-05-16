"""
週次功能測試
"""
import pytest
from datetime import date, timedelta
from grade_tui.services.grade import GradeService
from grade_tui.services.class_service import ClassService
from grade_tui.services.student import StudentService
from grade_tui.database.connection import DatabaseConnection


@pytest.fixture
def db(tmp_path):
    """測試用資料庫連線"""
    db_path = tmp_path / "test_week_feature.db"
    db = DatabaseConnection(db_path)
    db.initialize_schema()

    # 建立測試資料
    db.execute(
        "INSERT INTO users (id, username, display_name, role) VALUES (1, 'test', 'Test User', 'teacher')"
    )
    db.execute(
        """
        INSERT INTO classes (id, name, year, semester, created_by)
        VALUES (1, '測試課程', 2026, 2, 1)
        """
    )
    db.execute(
        """
        INSERT INTO students (id, student_id, name, department)
        VALUES (1, '113213001', '測試學生', '資管系2')
        """
    )
    db.execute(
        """
        INSERT INTO class_students (class_id, student_id)
        VALUES (1, 1)
        """
    )

    yield db

    db.close()


def test_get_current_week_no_config(db):
    """測試未設定學期開始日期時的週次計算"""
    grade_service = GradeService(db)

    week = grade_service.get_current_week(class_id=1)
    assert week is None


def test_set_semester_config(db):
    """測試設定學期配置"""
    class_service = ClassService(db)

    start_date = date(2026, 2, 24)
    updated = class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    assert updated.semester_start_date == start_date
    assert updated.total_weeks == 16
    assert updated.midterm_max_score == 100.0
    assert updated.final_max_score == 100.0


def test_set_exam_max_scores(db):
    """測試設定期中/期末滿分"""
    class_service = ClassService(db)

    updated = class_service.update_semester_config(
        class_id=1,
        midterm_max_score=120.0,
        final_max_score=110.0
    )

    assert updated.midterm_max_score == 120.0
    assert updated.final_max_score == 110.0


def test_get_current_week_with_config(db):
    """測試設定學期後的週次計算"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期為 2026-02-24
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 測試第一週（開始日期當天）
    week1 = grade_service.get_current_week(1, start_date)
    assert week1 == 1

    # 測試第二週（開始後 7 天）
    week2 = grade_service.get_current_week(1, start_date + timedelta(days=7))
    assert week2 == 2

    # 測試第三週（開始後 14 天）
    week3 = grade_service.get_current_week(1, start_date + timedelta(days=14))
    assert week3 == 3

    # 測試學期尚未開始
    before = grade_service.get_current_week(1, start_date - timedelta(days=1))
    assert before is None

    # 測試學期已結束（16 週後）
    after = grade_service.get_current_week(1, start_date + timedelta(days=16*7))
    assert after is None


def test_add_interaction_with_week_number(db):
    """測試加分時自動記錄週次"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 在第二週加分
    interaction_date = start_date + timedelta(days=10)  # 第 2 週
    interaction = grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=1.0,
        recorded_by=1,
        interaction_date=interaction_date,
        note="測試加分"
    )

    assert interaction.week_number == 2
    assert interaction.date == interaction_date


def test_get_interactions_by_week(db):
    """測試按週次查詢加分記錄"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 新增多筆加分記錄
    # 第 1 週
    grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=1.0,
        recorded_by=1,
        interaction_date=start_date,
        note="第 1 週"
    )

    # 第 2 週
    grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=2.0,
        recorded_by=1,
        interaction_date=start_date + timedelta(days=7),
        note="第 2 週"
    )

    grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=1.5,
        recorded_by=1,
        interaction_date=start_date + timedelta(days=10),
        note="第 2 週 again"
    )

    # 查詢第 2 週的記錄
    week2_records = grade_service.get_interactions_by_week(class_id=1, week_number=2)

    assert len(week2_records) == 2
    total_score = sum(interaction.score for _, interaction in week2_records)
    assert total_score == 3.5


def test_get_week_summary(db):
    """測試週次摘要"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 新增多筆加分記錄
    for i in range(5):
        grade_service.add_daily_interaction(
            class_id=1,
            student_id=1,
            score=1.0,
            recorded_by=1,
            interaction_date=start_date + timedelta(days=i),
            note=f"第 1 週 - {i}"
        )

    for i in range(3):
        grade_service.add_daily_interaction(
            class_id=1,
            student_id=1,
            score=1.0,
            recorded_by=1,
            interaction_date=start_date + timedelta(days=7+i),
            note=f"第 2 週 - {i}"
        )

    # 取得週次摘要
    summary = grade_service.get_week_summary(class_id=1)

    assert summary[1] == 5
    assert summary[2] == 3


def test_update_total_weeks_validation(db):
    """測試總週數驗證"""
    class_service = ClassService(db)

    # 測試無效的總週數
    with pytest.raises(ValueError, match="總週數必須是 16 或 18"):
        class_service.update_semester_config(
            class_id=1,
            total_weeks=20
        )


def test_update_semester_config_missing_class_raises(db):
    """測試更新不存在班級時會拋出錯誤"""
    class_service = ClassService(db)

    with pytest.raises(ValueError, match="Class 999 does not exist"):
        class_service.update_semester_config(
            class_id=999,
            total_weeks=16
        )


def test_week_calculation_18_weeks(db):
    """測試 18 週學期的週次計算"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定 18 週學期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=18
    )

    # 測試第 17 週
    week17 = grade_service.get_current_week(1, start_date + timedelta(days=16*7))
    assert week17 == 17

    # 測試第 18 週
    week18 = grade_service.get_current_week(1, start_date + timedelta(days=17*7))
    assert week18 == 18

    # 測試第 19 週（超出範圍）
    after = grade_service.get_current_week(1, start_date + timedelta(days=18*7))
    assert after is None


def test_get_date_for_week(db):
    """測試根據週次計算日期"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 測試第 1 週
    week1_date = grade_service.get_date_for_week(class_id=1, week_number=1)
    assert week1_date == start_date

    # 測試第 2 週
    week2_date = grade_service.get_date_for_week(class_id=1, week_number=2)
    assert week2_date == start_date + timedelta(days=7)

    # 測試第 16 週
    week16_date = grade_service.get_date_for_week(class_id=1, week_number=16)
    assert week16_date == start_date + timedelta(days=15*7)

    # 測試無效的週次（0）
    invalid_date = grade_service.get_date_for_week(class_id=1, week_number=0)
    assert invalid_date is None

    # 測試超出範圍的週次（17）
    out_of_range = grade_service.get_date_for_week(class_id=1, week_number=17)
    assert out_of_range is None


def test_negative_score_support(db):
    """測試扣分（負數）支援"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 測試正分
    grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=2.0,
        recorded_by=1,
        interaction_date=start_date,
        note="加分"
    )

    # 測試負分（扣分）
    grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=-1.0,
        recorded_by=1,
        interaction_date=start_date,
        note="遲到扣分"
    )

    # 驗證總分
    total = grade_service.get_student_interaction_score(class_id=1, student_id=1)
    assert total == 1.0  # 2.0 - 1.0 = 1.0


def test_past_week_supplement(db):
    """測試過去週次補登"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    # 設定學期開始日期
    start_date = date(2026, 2, 24)
    class_service.update_semester_config(
        class_id=1,
        semester_start_date=start_date,
        total_weeks=16
    )

    # 補登第 1 週的記錄（假設現在是第 3 週）
    week1_date = grade_service.get_date_for_week(class_id=1, week_number=1)
    interaction = grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=1.5,
        recorded_by=1,
        interaction_date=week1_date,
        note="補登第 1 週"
    )

    # 驗證記錄的週次
    assert interaction.week_number == 1
    assert interaction.date == week1_date

    # 補登第 2 週的記錄
    week2_date = grade_service.get_date_for_week(class_id=1, week_number=2)
    interaction2 = grade_service.add_daily_interaction(
        class_id=1,
        student_id=1,
        score=2.0,
        recorded_by=1,
        interaction_date=week2_date,
        note="補登第 2 週"
    )

    # 驗證記錄的週次
    assert interaction2.week_number == 2
    assert interaction2.date == week2_date

    # 驗證週次摘要
    summary = grade_service.get_week_summary(class_id=1)
    assert summary[1] == 1
    assert summary[2] == 1


def test_week_boundary_day6_still_week1(db):
    """第 6 天（週 1 最後一天）應仍是第 1 週。"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    start_date = date(2026, 2, 24)
    class_service.update_semester_config(class_id=1, semester_start_date=start_date, total_weeks=16)

    # days_diff=6 → 6 // 7 + 1 = 1
    assert grade_service.get_current_week(1, start_date + timedelta(days=6)) == 1


def test_week_boundary_last_day_of_semester(db):
    """16 週學期最後一天（第 111 天）應仍是第 16 週，不是 None。"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    start_date = date(2026, 2, 24)
    class_service.update_semester_config(class_id=1, semester_start_date=start_date, total_weeks=16)

    last_day = start_date + timedelta(days=16 * 7 - 1)  # days_diff=111 → 111 // 7 + 1 = 16
    assert grade_service.get_current_week(1, last_day) == 16


def test_week_boundary_first_day_of_week2(db):
    """第 7 天（週 2 第一天）應是第 2 週。"""
    class_service = ClassService(db)
    grade_service = GradeService(db)

    start_date = date(2026, 2, 24)
    class_service.update_semester_config(class_id=1, semester_start_date=start_date, total_weeks=16)

    # days_diff=7 → 7 // 7 + 1 = 2
    assert grade_service.get_current_week(1, start_date + timedelta(days=7)) == 2
