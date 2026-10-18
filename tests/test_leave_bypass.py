"""
學習單請假 bypass 政策測試

需求：學習單算平常成績；學生於某學習單的「上課日期(lesson_date)」當天
請假(leave) → 該份學習單整份排除（不進分子也不進分母），等同「應算份數」少一份。

涵蓋：
- 5 份學習單、請假 1 次 → 平均以其餘 4 份計
- 曠課 (absent) 不觸發 bypass
- 全部學習單皆請假 → 學習單平均為 None，且總成績權重被剔除
- 請假優先於已登記分數
- 未設 lesson_date 的學習單無法被 bypass
- add_attendance_record 接受 'leave'
"""
import pytest
from datetime import date

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.grade import GradeService


CLASS_ID = 1
STU_A = 1  # 甲生
STU_B = 2  # 乙生
TEACHER = 1
LESSON_DATES = [
    date(2024, 9, 3),
    date(2024, 9, 10),
    date(2024, 9, 17),
    date(2024, 9, 24),
    date(2024, 10, 1),
]


@pytest.fixture
def db():
    """測試用資料庫（一班兩位學生，含學期設定）"""
    db = DatabaseConnection(":memory:")
    db.initialize_schema()
    db.execute(
        "INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
        ("teacher", "教師", "teacher"),
    )
    db.execute(
        "INSERT INTO classes "
        "(name, year, semester, created_by, semester_start_date, total_weeks) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        ("測試班級", 2026, 2, 1, "2024-09-01", 16),
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213001", "甲生", "資管系2"),
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213002", "乙生", "資管系2"),
    )
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 1)")
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 2)")
    yield db
    db.close()


@pytest.fixture
def grade_service(db):
    return GradeService(db)


def _make_worksheets(gs, n=5, max_score=100.0):
    """建立 n 份學習單，逐一對應 LESSON_DATES。"""
    return [
        gs.create_assignment(
            CLASS_ID,
            f"學習單{i + 1}",
            max_score=max_score,
            weight=1.0,
            category="worksheet",
            lesson_date=LESSON_DATES[i],
        )
        for i in range(n)
    ]


# ========== 核心：5 份請假 1 次 → 以 4 份計 ==========

def test_leave_bypasses_that_days_worksheet(grade_service):
    """甲生在第 2 份學習單的上課日請假 → 該份排除，平均以其餘 4 份計。"""
    ws = _make_worksheets(grade_service)
    # 第 2 份（請假那份）得 0，其餘 4 份滿分
    grade_service.record_assignment_score(ws[0].id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[1].id, STU_A, 0.0, TEACHER)
    grade_service.record_assignment_score(ws[2].id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[3].id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[4].id, STU_A, 100.0, TEACHER)

    grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[1], "leave", TEACHER
    )

    avg = grade_service.get_student_assignment_average(CLASS_ID, STU_A, "worksheet")
    # bypass：(100+100+100+100)/4 = 100；若未 bypass 則為 80
    assert avg == pytest.approx(100.0)


def test_no_leave_counts_all_worksheets(grade_service):
    """對照組：乙生未請假，5 份全計 → (100*4+0)/5 = 80。"""
    ws = _make_worksheets(grade_service)
    grade_service.record_assignment_score(ws[0].id, STU_B, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[1].id, STU_B, 0.0, TEACHER)
    grade_service.record_assignment_score(ws[2].id, STU_B, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[3].id, STU_B, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[4].id, STU_B, 100.0, TEACHER)

    avg = grade_service.get_student_assignment_average(CLASS_ID, STU_B, "worksheet")
    assert avg == pytest.approx(80.0)


# ========== 曠課不觸發 bypass ==========

def test_absent_does_not_bypass(grade_service):
    """同一天登記『曠課』(absent) → 不 bypass，該份仍算 0。"""
    ws = _make_worksheets(grade_service)
    grade_service.record_assignment_score(ws[0].id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[1].id, STU_A, 0.0, TEACHER)
    grade_service.record_assignment_score(ws[2].id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[3].id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws[4].id, STU_A, 100.0, TEACHER)

    grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[1], "absent", TEACHER
    )

    avg = grade_service.get_student_assignment_average(CLASS_ID, STU_A, "worksheet")
    assert avg == pytest.approx(80.0)


# ========== 請假優先於已登記分數 ==========

def test_leave_overrides_recorded_score(grade_service):
    """即使請假那份已有分數，仍整份排除。"""
    ws = _make_worksheets(grade_service, n=2)
    grade_service.record_assignment_score(ws[0].id, STU_A, 60.0, TEACHER)
    grade_service.record_assignment_score(ws[1].id, STU_A, 100.0, TEACHER)  # 這份請假

    grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[1], "leave", TEACHER
    )

    avg = grade_service.get_student_assignment_average(CLASS_ID, STU_A, "worksheet")
    # 只剩第 1 份 60 → 60；若把 100 計入則為 80
    assert avg == pytest.approx(60.0)


# ========== 全部請假 → None 且總成績權重剔除 ==========

def test_all_worksheets_bypassed_returns_none(grade_service):
    """全部學習單皆請假 → 學習單平均為 None。"""
    ws = _make_worksheets(grade_service)
    for w in ws:
        grade_service.record_assignment_score(w.id, STU_A, 50.0, TEACHER)
    for d in LESSON_DATES:
        grade_service.add_attendance_record(CLASS_ID, STU_A, d, "leave", TEACHER)

    assert grade_service.get_student_assignment_average(CLASS_ID, STU_A, "worksheet") is None


def test_all_worksheets_bypassed_drops_weight_from_total(grade_service):
    """全部學習單請假 → with_total 不計入學習單權重，總成績只由其餘類別構成。"""
    ws = _make_worksheets(grade_service)
    for w in ws:
        grade_service.record_assignment_score(w.id, STU_A, 50.0, TEACHER)
    for d in LESSON_DATES:
        grade_service.add_attendance_record(CLASS_ID, STU_A, d, "leave", TEACHER)

    exam = grade_service.create_exam(CLASS_ID, "期中考", "midterm", max_score=100.0)
    grade_service.record_exam_score(exam.id, STU_A, 70.0, TEACHER)

    weights = {"worksheet": 20.0, "midterm": 80.0}
    summary = grade_service.get_student_grade_summary(CLASS_ID, STU_A)
    assert summary.worksheet_score is None

    total = summary.with_total(weights).total_score
    # 學習單 None 被剔除 → 分母只剩 midterm 80 → 總成績 = 70
    assert total == pytest.approx(70.0)


# ========== 輔助查詢與邊界 ==========

def test_get_leave_bypassed_assignment_ids(grade_service):
    """回傳因請假被 bypass 的項目 id 集合。"""
    ws = _make_worksheets(grade_service, n=3)
    grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[1], "leave", TEACHER
    )
    bypassed = grade_service.get_leave_bypassed_assignment_ids(CLASS_ID, STU_A)
    assert bypassed == {ws[1].id}


def test_worksheet_without_lesson_date_cannot_be_bypassed(grade_service):
    """未設 lesson_date 的學習單永不被 bypass。"""
    ws_dated = grade_service.create_assignment(
        CLASS_ID, "有日期", max_score=100.0, weight=1.0,
        category="worksheet", lesson_date=LESSON_DATES[0],
    )
    ws_undated = grade_service.create_assignment(
        CLASS_ID, "無日期", max_score=100.0, weight=1.0,
        category="worksheet", lesson_date=None,
    )
    grade_service.record_assignment_score(ws_dated.id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(ws_undated.id, STU_A, 0.0, TEACHER)

    # 對「有日期」那天請假 → 只 bypass 有日期那份；無日期那份仍計 0
    grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[0], "leave", TEACHER
    )
    bypassed = grade_service.get_leave_bypassed_assignment_ids(CLASS_ID, STU_A)
    assert bypassed == {ws_dated.id}

    avg = grade_service.get_student_assignment_average(CLASS_ID, STU_A, "worksheet")
    # 只剩無日期那份 0 → 0
    assert avg == pytest.approx(0.0)


def test_add_attendance_record_accepts_leave(grade_service):
    """add_attendance_record 接受 'leave'（migration / CHECK / 驗證正常）。"""
    record = grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[0], "leave", TEACHER, note="病假"
    )
    assert record.record_type == "leave"
    assert record.note == "病假"


def test_add_attendance_record_rejects_unknown_type(grade_service):
    """未知類型仍被拒絕。"""
    with pytest.raises(ValueError):
        grade_service.add_attendance_record(
            CLASS_ID, STU_A, LESSON_DATES[0], "vacation", TEACHER
        )


def test_assignment_category_unaffected_by_leave(grade_service):
    """一般作業（無 lesson_date）不受請假影響。"""
    a1 = grade_service.create_assignment(CLASS_ID, "HW1", max_score=100.0, weight=1.0)
    a2 = grade_service.create_assignment(CLASS_ID, "HW2", max_score=100.0, weight=1.0)
    grade_service.record_assignment_score(a1.id, STU_A, 100.0, TEACHER)
    grade_service.record_assignment_score(a2.id, STU_A, 0.0, TEACHER)

    grade_service.add_attendance_record(
        CLASS_ID, STU_A, LESSON_DATES[0], "leave", TEACHER
    )
    avg = grade_service.get_student_assignment_average(CLASS_ID, STU_A, "assignment")
    assert avg == pytest.approx(50.0)
