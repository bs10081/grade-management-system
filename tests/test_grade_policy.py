"""
成績計算政策回歸測試

涵蓋：
- 作業平均按滿分正規化、缺交算 0
- 缺考算 0、班上沒有的項目不計權重
- 服務層分數範圍驗證
- 班級統計選單（原本因呼叫不存在的方法而崩潰）
"""
import pytest
from pathlib import Path
from unittest.mock import patch

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.grade import GradeService
from grade_tui.services.student import StudentService
from grade_tui.services.export import ExcelService


@pytest.fixture
def db(tmp_path):
    """測試用資料庫（一班兩位學生）"""
    db = DatabaseConnection(tmp_path / "test_policy.db")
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


# ========== 作業平均 ==========

def test_assignment_average_normalizes_by_max_score(grade_service):
    """不同滿分的作業先換算百分制再平均（90/100 與 9/10 都是九成 → 90）"""
    a1 = grade_service.create_assignment(1, "HW1", max_score=100.0, weight=1.0)
    a2 = grade_service.create_assignment(1, "HW2", max_score=10.0, weight=1.0)
    grade_service.record_assignment_score(a1.id, 1, 90.0, 1)
    grade_service.record_assignment_score(a2.id, 1, 9.0, 1)

    avg = grade_service.get_student_assignment_average(1, 1)
    assert avg == pytest.approx(90.0)


def test_assignment_average_missing_submission_counts_zero(grade_service):
    """缺交的作業計 0 分（一份 90、一份缺交 → 平均 45）"""
    a1 = grade_service.create_assignment(1, "HW1", max_score=100.0, weight=1.0)
    grade_service.create_assignment(1, "HW2", max_score=100.0, weight=1.0)
    grade_service.record_assignment_score(a1.id, 1, 90.0, 1)

    avg = grade_service.get_student_assignment_average(1, 1)
    assert avg == pytest.approx(45.0)


def test_assignment_average_none_when_no_assignments(grade_service):
    """班上沒有任何作業時回傳 None（不適用，而非 0 分）"""
    assert grade_service.get_student_assignment_average(1, 1) is None


def test_assignment_average_filters_by_category(db, grade_service):
    """作業平均依 category 過濾：作業與學習單各自獨立計算"""
    hw = grade_service.create_assignment(1, "作業", max_score=100.0, weight=1.0)
    ws = grade_service.create_assignment(1, "學習單", max_score=10.0, weight=1.0)
    db.execute("UPDATE assignments SET category='worksheet' WHERE id=?", (ws.id,))
    grade_service.record_assignment_score(hw.id, 1, 80.0, 1)
    grade_service.record_assignment_score(ws.id, 1, 9.0, 1)

    # 預設 category='assignment' → 只算作業
    assert grade_service.get_student_assignment_average(1, 1) == pytest.approx(80.0)
    assert grade_service.get_student_assignment_average(
        1, 1, category="assignment"
    ) == pytest.approx(80.0)
    assert grade_service.get_student_assignment_average(
        1, 1, category="worksheet"
    ) == pytest.approx(90.0)


def test_grade_summary_six_categories_weighted(db, grade_service):
    """學期總成績納入學習單與 AI Workshop 兩個新類別並正確加權"""
    grade_service.add_daily_interaction(1, 1, 10.0, 1)
    hw = grade_service.create_assignment(1, "作業", max_score=100.0, weight=1.0)
    grade_service.record_assignment_score(hw.id, 1, 80.0, 1)
    ws = grade_service.create_assignment(1, "學習單", max_score=100.0, weight=1.0)
    db.execute("UPDATE assignments SET category='worksheet' WHERE id=?", (ws.id,))
    grade_service.record_assignment_score(ws.id, 1, 60.0, 1)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 70.0, 1)
    final = grade_service.create_exam(1, "期末考", "final", 100.0)
    grade_service.record_exam_score(final.id, 1, 90.0, 1)
    workshop = grade_service.create_exam(1, "AI Workshop", "workshop", 100.0)
    grade_service.record_exam_score(workshop.id, 1, 50.0, 1)

    weights = {
        "interaction": 10, "worksheet": 10, "assignment": 20,
        "midterm": 20, "final": 20, "workshop": 20,
    }
    summary = grade_service.get_student_grade_summary(1, 1).with_total(weights)

    assert summary.worksheet_score == pytest.approx(60.0)
    assert summary.assignment_score == pytest.approx(80.0)
    assert summary.workshop_score == pytest.approx(50.0)
    # (10*10 + 60*10 + 80*20 + 70*20 + 90*20 + 50*20) / 100 = 65.0
    assert summary.total_score == pytest.approx(65.0)


def test_workshop_exam_counts_nothing_without_weight(db, grade_service):
    """未設權重時 AI Workshop 不影響總分（weights.get → 0）"""
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 80.0, 1)
    workshop = grade_service.create_exam(1, "AI Workshop", "workshop", 100.0)
    grade_service.record_exam_score(workshop.id, 1, 40.0, 1)

    # 只有 midterm 有權重 → workshop 的 40 分不被計入
    summary = grade_service.get_student_grade_summary(1, 1).with_total({"midterm": 100})
    assert summary.workshop_score == pytest.approx(40.0)
    assert summary.total_score == pytest.approx(80.0)


def test_record_assignment_score_rejects_out_of_range(grade_service):
    """服務層擋下超過滿分或負數的作業分數"""
    a1 = grade_service.create_assignment(1, "HW1", max_score=10.0, weight=1.0)

    with pytest.raises(ValueError, match="between 0 and"):
        grade_service.record_assignment_score(a1.id, 1, 11.0, 1)
    with pytest.raises(ValueError, match="between 0 and"):
        grade_service.record_assignment_score(a1.id, 1, -1.0, 1)


def test_create_assignment_rejects_invalid_max_score_and_weight(grade_service):
    with pytest.raises(ValueError):
        grade_service.create_assignment(1, "壞作業", max_score=0.0)
    with pytest.raises(ValueError):
        grade_service.create_assignment(1, "壞作業", max_score=100.0, weight=0.0)


# ========== 學期總成績（缺考算 0） ==========

def _set_default_weights(grade_service):
    grade_service.set_grade_weight(1, "interaction", 10.0)
    grade_service.set_grade_weight(1, "assignment", 30.0)
    grade_service.set_grade_weight(1, "midterm", 30.0)
    grade_service.set_grade_weight(1, "final", 30.0)


def test_missing_exam_counts_zero_in_total(grade_service):
    """班上有期末考但學生缺考 → 期末以 0 分計，權重不重新分配"""
    _set_default_weights(grade_service)

    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    final = grade_service.create_exam(1, "期末考", "final", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 80.0, 1)
    grade_service.record_exam_score(final.id, 1, 90.0, 1)
    # 乙生（id=2）只考了期中，期末缺考
    grade_service.record_exam_score(midterm.id, 2, 80.0, 1)

    weights = grade_service.get_class_weights(1)

    # 沒有互動、沒有作業 → 該兩項不適用，分母 = 30 + 30
    summary_full = grade_service.get_student_grade_summary(1, 1).with_total(weights)
    assert summary_full.total_score == pytest.approx((80 * 30 + 90 * 30) / 60)

    summary_absent = grade_service.get_student_grade_summary(1, 2).with_total(weights)
    assert summary_absent.final_score == 0.0
    assert summary_absent.total_score == pytest.approx((80 * 30 + 0 * 30) / 60)


def test_category_without_items_excluded_from_total(grade_service):
    """班上根本沒建期末考 → 期末權重不計入（學期中匯出不被未考的考試拉低）"""
    _set_default_weights(grade_service)

    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 80.0, 1)

    weights = grade_service.get_class_weights(1)
    summary = grade_service.get_student_grade_summary(1, 1).with_total(weights)

    assert summary.final_score is None
    assert summary.total_score == pytest.approx(80.0)


def test_interaction_score_capped_at_100_in_total(grade_service):
    """課堂互動累加點數超過 100 → 摘要保留原始點數，但計入總成績時封顶 100"""
    from datetime import date

    grade_service.set_grade_weight(1, "interaction", 100.0)

    grade_service.add_daily_interaction(1, 1, 90.0, 1, date(2026, 3, 3))
    grade_service.add_daily_interaction(1, 1, 60.0, 1, date(2026, 3, 4))  # 合計 150

    weights = grade_service.get_class_weights(1)
    summary = grade_service.get_student_grade_summary(1, 1)
    assert summary.interaction_score == pytest.approx(150.0)  # 原始點數不變
    assert summary.with_total(weights).total_score == pytest.approx(100.0)  # 封顶後計入


def test_exam_percentage_normalized_in_summary(grade_service):
    """非百分制考試（滿分 120）在摘要中換算為百分制"""
    _set_default_weights(grade_service)

    midterm = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(midterm.id, 1, 90.0, 1)

    summary = grade_service.get_student_grade_summary(1, 1)
    assert summary.midterm_score == pytest.approx(90.0 / 120.0 * 100.0)


# ========== Excel 匯出 ==========

def test_export_total_rounded_and_stale_cells_cleared(db, grade_service, tmp_path):
    """匯出範本：總分四捨五入到小數兩位；缺成績的儲存格清空不殘留舊值"""
    import openpyxl

    _set_default_weights(grade_service)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 85.0, 1)
    grade_service.add_daily_interaction(1, 1, 5.0, 1)

    # 範本中預填過期的期末考成績（學生實際沒有期末成績）
    excel_path = tmp_path / "template.xlsx"
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.cell(11, 2, "113213001")
    sheet.cell(11, 24, 99.0)  # X 欄殘留舊值
    workbook.save(excel_path)
    workbook.close()

    excel_service = ExcelService(db)
    result = excel_service.export_to_excel(excel_path, 1)
    assert result["exported_count"] == 1

    workbook = openpyxl.load_workbook(excel_path)
    sheet = workbook.active
    # 舊的期末成績被清空
    assert sheet.cell(11, 24).value is None
    # 總分為兩位小數（互動 5 分權重 10、期中 85 權重 30，期末未建立不計）
    total = sheet.cell(11, 25).value
    assert total == round(total, 2)
    assert total == pytest.approx(round((5 * 10 + 85 * 30) / 40, 2))
    workbook.close()
    result["backup_path"].unlink()


def test_create_grade_excel_writes_zero_daily_score(db, grade_service, tmp_path):
    """有登記 0 分的日期要寫出 0，不能與沒記錄混淆"""
    import openpyxl
    from datetime import date

    grade_service.add_daily_interaction(1, 1, 0.0, 1, date(2026, 3, 3))

    excel_service = ExcelService(db)
    excel_path = tmp_path / "zero_score.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)
    sheet = workbook["平時成績"]
    assert sheet.cell(2, 4).value == 0.0   # 甲生有 0 分記錄
    assert sheet.cell(3, 4).value is None  # 乙生沒有記錄 → 留白
    workbook.close()


# ========== 班級統計（原崩潰路徑） ==========

def test_class_statistics_does_not_crash(db, grade_service, monkeypatch, capsys):
    """選單 11 班級統計：原本呼叫不存在的方法會 AttributeError 崩潰"""
    from grade_tui.console import ConsoleGradeSystem

    _set_default_weights(grade_service)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 80.0, 1)

    monkeypatch.setattr("builtins.input", lambda *args: "")

    with patch("grade_tui.console.get_db", return_value=db):
        system = ConsoleGradeSystem()
        system._class_statistics()

    output = capsys.readouterr().out
    assert "班級統計" in output
    assert "平均" in output
