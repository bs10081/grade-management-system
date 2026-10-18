"""
測試 Excel 匯出服務
"""
import pytest
from datetime import datetime
import openpyxl
import sqlite3

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.export import ExcelService


@pytest.fixture
def db(tmp_path):
    """測試用資料庫"""
    db_path = tmp_path / "test_export.db"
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
def excel_service(db):
    """Excel 服務實例"""
    return ExcelService(db)


@pytest.fixture
def temp_excel(tmp_path):
    """建立臨時 Excel 檔案"""
    excel_path = tmp_path / "test_grades.xlsx"

    # 建立基本 Excel 結構
    workbook = openpyxl.Workbook()
    sheet = workbook.active

    # 寫入表頭（第 10 列）
    sheet.cell(10, 1, "系所")  # A
    sheet.cell(10, 2, "學號")  # B
    sheet.cell(10, 3, "姓名")  # C
    sheet.cell(10, 22, "平時成績")  # V
    sheet.cell(10, 23, "期中考")  # W
    sheet.cell(10, 24, "期末考")  # X
    sheet.cell(10, 25, "學期成績")  # Y

    # 寫入測試學生（第 11 列）
    sheet.cell(11, 1, "資管系2")
    sheet.cell(11, 2, "113213001")
    sheet.cell(11, 3, "測試學生")

    workbook.save(excel_path)
    workbook.close()

    return excel_path


def test_backup_excel(excel_service, temp_excel):
    """測試備份 Excel 檔案"""
    # 執行備份
    backup_path = excel_service.backup_excel(temp_excel)

    # 確認備份檔案存在
    assert backup_path.exists()

    # 確認備份檔名格式正確（包含時間戳）
    assert "backup" in backup_path.name
    assert temp_excel.stem in backup_path.name
    assert backup_path.suffix == ".xlsx"

    # 確認備份檔案可以開啟
    workbook = openpyxl.load_workbook(backup_path)
    sheet = workbook.active
    assert sheet.cell(11, 2).value == "113213001"  # 驗證內容
    workbook.close()

    # 清理備份檔案
    backup_path.unlink()


def test_backup_excel_file_not_found(excel_service, tmp_path):
    """測試備份不存在的檔案"""
    non_existent = tmp_path / "non_existent.xlsx"

    with pytest.raises(FileNotFoundError):
        excel_service.backup_excel(non_existent)


def test_export_to_excel_with_grades(excel_service, db, temp_excel):
    """測試匯出成績到 Excel（含備份和成績寫入）"""
    # 準備測試資料：設定權重
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    grade_service.set_grade_weight(1, "interaction", 10.0)
    grade_service.set_grade_weight(1, "assignment", 30.0)
    grade_service.set_grade_weight(1, "midterm", 30.0)
    grade_service.set_grade_weight(1, "final", 30.0)

    # 建立成績資料
    # 課堂互動
    grade_service.add_daily_interaction(1, 1, 5.0, 1)
    grade_service.add_daily_interaction(1, 1, 3.0, 1)

    # 期中考
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 85.0, 1)

    # 期末考
    final = grade_service.create_exam(1, "期末考", "final", 100.0)
    grade_service.record_exam_score(final.id, 1, 90.0, 1)

    # 執行匯出
    result = excel_service.export_to_excel(temp_excel, 1)

    # 確認返回值
    assert result["exported_count"] == 1
    assert result["skipped_count"] == 0
    assert result["backup_path"] is not None
    assert result["backup_path"].exists()

    # 讀取 Excel 確認成績已寫入
    workbook = openpyxl.load_workbook(temp_excel)
    sheet = workbook.active

    # 驗證學號匹配
    assert sheet.cell(11, 2).value == "113213001"

    # 驗證平時成績（V 欄，col 22）
    assert sheet.cell(11, 22).value == 8.0  # 5 + 3

    # 驗證期中考（W 欄，col 23）
    assert sheet.cell(11, 23).value == 85.0

    # 驗證期末考（X 欄，col 24）
    assert sheet.cell(11, 24).value == 90.0

    # 驗證學期總成績（Y 欄，col 25）
    # 修正後的計算公式：根據實際存在的成績項目重新歸一化權重
    # 有效權重：互動 10% + 期中 30% + 期末 30% = 70%
    # 總分 = (8 * 10 + 85 * 30 + 90 * 30) / 70 = 5330 / 70 = 76.14
    expected_total = (8.0 * 10.0 + 85.0 * 30.0 + 90.0 * 30.0) / 70.0
    assert abs(sheet.cell(11, 25).value - expected_total) < 0.01

    workbook.close()

    # 清理備份檔案
    result["backup_path"].unlink()


def test_export_to_excel_normalizes_exam_scores_for_semester_total(
    excel_service,
    db,
    temp_excel
):
    """測試同步到既有 Excel 時，考試成績會先換算百分制再計入學期總成績"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    grade_service.set_grade_weight(1, "interaction", 10.0)
    grade_service.set_grade_weight(1, "assignment", 0.0)
    grade_service.set_grade_weight(1, "midterm", 30.0)
    grade_service.set_grade_weight(1, "final", 30.0)

    grade_service.add_daily_interaction(1, 1, 8.0, 1)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(midterm.id, 1, 101.0, 1)
    final = grade_service.create_exam(1, "期末考", "final", 100.0)
    grade_service.record_exam_score(final.id, 1, 90.0, 1)

    result = excel_service.export_to_excel(temp_excel, 1)

    workbook = openpyxl.load_workbook(temp_excel)
    sheet = workbook.active

    assert sheet.cell(11, 23).value == 101.0
    assert sheet.cell(11, 24).value == 90.0

    expected_total = (
        8.0 * 10.0 +
        (101.0 / 120.0 * 100.0) * 30.0 +
        90.0 * 30.0
    ) / 70.0
    assert abs(sheet.cell(11, 25).value - expected_total) < 0.01

    workbook.close()
    result["backup_path"].unlink()


def test_export_to_excel_student_not_in_excel(excel_service, db, temp_excel):
    """測試匯出時學生不在 Excel 中（應跳過）"""
    # 新增一個 Excel 中不存在的學生
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213999", "不存在的學生", "資管系2")
    )
    db.execute(
        "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)",
        (1, 2)
    )

    # 執行匯出
    result = excel_service.export_to_excel(temp_excel, 1)

    # 第一個學生應該匯出，第二個應該跳過
    assert result["exported_count"] == 1
    assert result["skipped_count"] == 1

    # 清理備份檔案
    result["backup_path"].unlink()


def test_export_to_excel_assignment_only_total_includes_assignment(excel_service, db, temp_excel):
    """測試舊格式匯出會將作業成績納入學期總分"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    grade_service.set_grade_weight(1, "interaction", 0.0)
    grade_service.set_grade_weight(1, "assignment", 100.0)
    grade_service.set_grade_weight(1, "midterm", 0.0)
    grade_service.set_grade_weight(1, "final", 0.0)

    assignment = grade_service.create_assignment(1, "作業一", 100.0)
    grade_service.record_assignment_score(assignment.id, 1, 88.0, 1)

    result = excel_service.export_to_excel(temp_excel, 1)

    workbook = openpyxl.load_workbook(temp_excel)
    sheet = workbook.active
    assert sheet.cell(11, 25).value == 88.0
    workbook.close()

    result["backup_path"].unlink()


def test_import_from_excel_invalid_class_raises_value_error(excel_service, temp_excel):
    """測試匯入到不存在的班級會直接失敗"""
    with pytest.raises(ValueError, match="Class 999 does not exist"):
        excel_service.import_from_excel(temp_excel, 999)


def test_import_from_excel_duplicate_enrollment_counts_success(excel_service, db, temp_excel):
    """測試重複選課視為成功但不重複新增資料"""
    success, fail = excel_service.import_from_excel(temp_excel, 1)

    assert success == 1
    assert fail == 0
    row = db.fetchone(
        """
        SELECT COUNT(*) AS count
        FROM class_students
        WHERE class_id = ? AND student_id = ?
        """,
        (1, 1)
    )
    assert row["count"] == 1


def test_import_from_excel_rolls_back_unexpected_enrollment_failure(
    excel_service,
    db,
    temp_excel,
    monkeypatch
):
    """測試非預期 enrollment 失敗會 rollback 該列"""
    workbook = openpyxl.load_workbook(temp_excel)
    sheet = workbook.active
    sheet.cell(11, 2, "113213099")
    sheet.cell(11, 3, "回滾學生")
    workbook.save(temp_excel)
    workbook.close()

    def broken_add_student_to_class(class_id, student_id):
        raise sqlite3.IntegrityError("FOREIGN KEY constraint failed")

    monkeypatch.setattr(
        excel_service.student_service,
        "add_student_to_class",
        broken_add_student_to_class
    )

    success, fail = excel_service.import_from_excel(temp_excel, 1)

    assert success == 0
    assert fail == 1
    assert db.fetchone(
        "SELECT id FROM students WHERE student_id = ?",
        ("113213099",)
    ) is None


def test_create_grade_excel_multi_sheets(excel_service, db, tmp_path):
    """測試建立多工作表 Excel 檔案"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)

    # 設定權重
    grade_service.set_grade_weight(1, "interaction", 10.0)
    grade_service.set_grade_weight(1, "assignment", 30.0)
    grade_service.set_grade_weight(1, "midterm", 30.0)
    grade_service.set_grade_weight(1, "final", 30.0)

    # 建立測試資料
    # 課堂互動（兩個不同日期）
    from datetime import date
    grade_service.add_daily_interaction(1, 1, 5.0, 1, date(2026, 2, 24))
    grade_service.add_daily_interaction(1, 1, 3.0, 1, date(2026, 3, 3))

    # 作業
    assignment = grade_service.create_assignment(1, "測試作業", 100.0)
    grade_service.record_assignment_score(assignment.id, 1, 95.0, 1)

    # 考試
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 85.0, 1)
    final = grade_service.create_exam(1, "期末考", "final", 100.0)
    grade_service.record_exam_score(final.id, 1, 90.0, 1)

    # 執行匯出
    excel_path = tmp_path / "multi_sheet_test.xlsx"
    result = excel_service.create_grade_excel(1, excel_path)

    # 驗證返回值
    assert result["exported_count"] == 1
    assert result["dates_count"] == 2
    assert result["assignments_count"] == 1
    assert result["excel_path"] == excel_path
    assert excel_path.exists()

    # 讀取 Excel 驗證結構
    workbook = openpyxl.load_workbook(excel_path)

    # 驗證工作表數量和名稱（含「學習單」與「設定」分頁，共 7 張）
    assert len(workbook.sheetnames) == 7
    for name in ("總覽", "平時成績", "作業", "學習單", "考試", "出缺席", "設定"):
        assert name in workbook.sheetnames

    # === 總覽工作表（計算欄改為公式）===
    sheet_overview = workbook["總覽"]
    assert sheet_overview.cell(1, 4).value == "平時總分"
    assert sheet_overview.cell(1, 5).value == "學習單"
    assert sheet_overview.cell(1, 6).value == "作業平均"
    assert sheet_overview.cell(1, 10).value == "學期成績"

    assert sheet_overview.cell(2, 1).value == "113213001"
    assert sheet_overview.cell(2, 3).value == "測試學生"
    # 平時總分/學習單/作業平均 → 跨表參照（2 日期→總分在 F；無學習單→平均在 D；1 作業→平均在 E）
    assert sheet_overview.cell(2, 4).value == "='平時成績'!F2"
    assert sheet_overview.cell(2, 5).value == "='學習單'!D2"
    assert sheet_overview.cell(2, 6).value == "='作業'!E2"
    assert sheet_overview.cell(2, 7).value == 85.0  # 期中考仍為原始值
    assert sheet_overview.cell(2, 8).value == 90.0  # 期末考原始值
    total_formula = sheet_overview.cell(2, 10).value
    assert total_formula.startswith("=IF(")
    assert "IFERROR(MIN(D2,100)*'設定'!$B$2,0)" in total_formula
    assert "SUM('設定'!$B$2:$B$7)" in total_formula

    # === 平時成績工作表（總分改 SUM 公式）===
    sheet_daily = workbook["平時成績"]
    assert sheet_daily.cell(1, 4).value == "2/24"
    assert sheet_daily.cell(1, 6).value == "總分"
    assert sheet_daily.cell(2, 4).value == 5.0  # 原始日分數
    assert sheet_daily.cell(2, 5).value == 3.0
    assert sheet_daily.cell(2, 6).value == "=SUM(D2:E2)"

    # === 作業工作表（滿分/權重輔助列、平均公式）===
    sheet_assignments = workbook["作業"]
    assert sheet_assignments.cell(1, 4).value == "測試作業"
    assert sheet_assignments.cell(1, 5).value == "平均"
    assert sheet_assignments.cell(2, 4).value == 95.0  # 原始分數
    avg_formula = sheet_assignments.cell(2, 5).value
    assert avg_formula.startswith("=IF(SUM(")
    assert "IFERROR(D2/D$3*100,0)*D$4" in avg_formula  # 逐項純量、無陣列
    assert sheet_assignments.cell(3, 1).value == "滿分"
    assert sheet_assignments.cell(3, 4).value == 100.0
    assert sheet_assignments.cell(4, 1).value == "權重"
    assert sheet_assignments.cell(4, 4).value == 1.0

    # === 考試工作表（滿分列）===
    sheet_exams = workbook["考試"]
    assert sheet_exams.cell(2, 4).value == 85.0
    assert sheet_exams.cell(2, 5).value == 90.0
    assert sheet_exams.cell(3, 1).value == "滿分"
    assert sheet_exams.cell(3, 4).value == 100.0  # 期中滿分
    assert sheet_exams.cell(3, 5).value == 100.0  # 期末滿分

    # === 設定工作表（六類別權重；不存在類別留空）===
    sheet_settings = workbook["設定"]
    assert sheet_settings.cell(2, 1).value == "平時(互動)"
    assert sheet_settings.cell(2, 2).value == 10.0
    assert sheet_settings.cell(4, 2).value == 30.0  # 作業
    assert sheet_settings.cell(3, 2).value is None  # 無學習單 → 留空
    assert sheet_settings.cell(7, 2).value is None  # 無 AI Workshop → 留空

    workbook.close()


def test_create_grade_excel_normalizes_exam_scores_for_semester_total(
    excel_service,
    db,
    tmp_path
):
    """測試多工作表匯出時保留原始分數，但學期成績用百分制換算考試"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    grade_service.set_grade_weight(1, "interaction", 10.0)
    grade_service.set_grade_weight(1, "assignment", 30.0)
    grade_service.set_grade_weight(1, "midterm", 30.0)
    grade_service.set_grade_weight(1, "final", 30.0)

    grade_service.add_daily_interaction(1, 1, 8.0, 1, datetime(2026, 2, 24).date())
    assignment = grade_service.create_assignment(1, "測試作業", 100.0)
    grade_service.record_assignment_score(assignment.id, 1, 95.0, 1)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(midterm.id, 1, 101.0, 1)
    final = grade_service.create_exam(1, "期末考", "final", 100.0)
    grade_service.record_exam_score(final.id, 1, 90.0, 1)

    excel_path = tmp_path / "normalized_exam_multi_sheet.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)
    sheet_overview = workbook["總覽"]
    sheet_exams = workbook["考試"]

    assert sheet_overview.cell(2, 7).value == 101.0  # 期中考原始值（col 7）
    assert sheet_exams.cell(2, 4).value == 101.0

    # 考試「滿分」列（N=1 → row 3）= 120，供總分公式換算百分比
    assert sheet_exams.cell(3, 1).value == "滿分"
    assert sheet_exams.cell(3, 4).value == 120.0
    # 學期成績為公式：期中以 G2/'考試'!$D$3*100 換算百分制（非直接用原始 101）
    total_formula = sheet_overview.cell(2, 10).value
    assert "IFERROR(G2/'考試'!$D$3*100*'設定'!$B$5,0)" in total_formula

    workbook.close()


# ========== Excel 美化（標示、統計列、出缺席表） ==========

def _add_second_student(db):
    """新增第二位學生（無任何成績）供標示測試。"""
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
        ("113213999", "二號學生", "資管系2")
    )
    db.execute(
        "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)", (1, 2)
    )


def test_create_grade_excel_attendance_sheet(excel_service, db, tmp_path):
    """第五工作表「出缺席」列出每人缺席/遲到次數"""
    from datetime import date
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    db.execute(
        "UPDATE classes SET semester_start_date = '2026-03-02' WHERE id = 1"
    )
    grade_service.add_attendance_record(1, 1, date(2026, 3, 3), "absent", 1)
    grade_service.add_attendance_record(1, 1, date(2026, 3, 10), "absent", 1)
    grade_service.add_attendance_record(1, 1, date(2026, 3, 17), "late", 1)

    excel_path = tmp_path / "attendance.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)
    sheet = workbook["出缺席"]
    assert sheet.cell(1, 1).value == "學號"
    assert sheet.cell(1, 4).value == "缺席次數"
    assert sheet.cell(1, 5).value == "遲到次數"
    assert sheet.cell(2, 1).value == "113213001"
    assert sheet.cell(2, 4).value == 2
    assert sheet.cell(2, 5).value == 1
    workbook.close()


def test_create_grade_excel_marks_missing_assignment_and_absent_exam(
    excel_service, db, tmp_path
):
    """未繳作業標黃底「未繳」；班上有考試但缺考標紅底「缺考」"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    _add_second_student(db)

    assignment = grade_service.create_assignment(1, "作業一", 100.0)
    grade_service.record_assignment_score(assignment.id, 1, 80.0, 1)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 85.0, 1)

    excel_path = tmp_path / "marks.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)

    # 作業表：學生 2 未繳 → 黃底「未繳」
    sheet_assignments = workbook["作業"]
    missing_cell = sheet_assignments.cell(3, 4)
    assert missing_cell.value == "未繳"
    assert missing_cell.fill.start_color.rgb == "FFFFF2CC"

    # 考試表 + 總覽：學生 2 缺考 → 紅底「缺考」（總覽期中欄為 col 7）
    for sheet, col in [(workbook["考試"], 4), (workbook["總覽"], 7)]:
        absent_cell = sheet.cell(3, col)
        assert absent_cell.value == "缺考"
        assert absent_cell.fill.start_color.rgb == "FFFFC7CE"
        assert absent_cell.font.color.rgb == "FF9C0006"

    # 班上沒有期末考 → 總覽期末欄（col 8）留白（不標缺考）
    assert workbook["總覽"].cell(2, 8).value is None
    workbook.close()


def test_create_grade_excel_zero_score_not_marked_missing(
    excel_service, db, tmp_path
):
    """登記 0 分是有效成績：照數字顯示，不標未繳"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    assignment = grade_service.create_assignment(1, "作業一", 100.0)
    grade_service.record_assignment_score(assignment.id, 1, 0.0, 1)

    excel_path = tmp_path / "zero.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)
    cell = workbook["作業"].cell(2, 4)
    assert cell.value == 0
    assert cell.fill.fill_type != "solid"
    workbook.close()


def test_create_grade_excel_red_font_for_failing_scores(
    excel_service, db, tmp_path
):
    """不及格紅字：考試以原始分數判斷（≥60 及格，不論滿分），學期成績仍以百分制 <60 紅字"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    _add_second_student(db)
    grade_service.set_grade_weight(1, "midterm", 100.0)

    midterm = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(midterm.id, 1, 60.0, 1)   # 原始 60 → 及格（即使只有 50%）
    grade_service.record_exam_score(midterm.id, 2, 59.0, 1)   # 原始 59 → 不及格

    excel_path = tmp_path / "failing.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)
    sheet_overview = workbook["總覽"]

    # 學生 1：原始分 60（120 滿分、僅 50%）→ 依原始分及格 → 不標紅字（黑字）（期中欄為 col 7）
    midterm_cell = sheet_overview.cell(2, 7)
    assert midterm_cell.value == 60.0
    assert midterm_cell.font.color.rgb != "FFFF0000"
    assert workbook["考試"].cell(2, 4).font.color.rgb != "FFFF0000"

    # 學生 2：原始分 59 → 不及格 → 紅字
    assert sheet_overview.cell(3, 7).value == 59.0
    assert sheet_overview.cell(3, 7).font.color.rgb == "FFFF0000"

    # 學期成績改為公式（值由 Excel 重算）；<60 不及格改用條件式格式（非寫入時字型）
    assert sheet_overview.cell(2, 10).value.startswith("=IF(")
    found = False
    for cf in sheet_overview.conditional_formatting:
        if str(cf.sqref) == "J2:J3":  # 兩位學生 → 資料列 2-3
            for rule in cf.rules:
                if rule.operator == "lessThan" and rule.formula == ["60"]:
                    found = True
    assert found, "學期成績欄應有 <60 的條件式格式"
    workbook.close()


def test_create_grade_excel_overview_statistics(excel_service, db, tmp_path):
    """總覽底部統計列：平均/最高/最低/有成績人數，粗體"""
    from grade_tui.services.grade import GradeService

    grade_service = GradeService(db)
    _add_second_student(db)

    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 80.0, 1)
    grade_service.record_exam_score(midterm.id, 2, 90.0, 1)

    excel_path = tmp_path / "stats.xlsx"
    excel_service.create_grade_excel(1, excel_path)

    workbook = openpyxl.load_workbook(excel_path)
    sheet = workbook["總覽"]

    # 兩位學生 → 資料佔 row 2-3，統計列從 row 4 起
    assert sheet.cell(4, 1).value == "平均"
    assert sheet.cell(5, 1).value == "最高"
    assert sheet.cell(6, 1).value == "最低"
    assert sheet.cell(7, 1).value == "有成績人數"

    # 期中欄（col 7）的統計改為公式（資料列 2-3）
    assert sheet.cell(4, 7).value == '=IFERROR(AVERAGE(G2:G3),"")'
    assert sheet.cell(5, 7).value == '=IFERROR(MAX(G2:G3),"")'
    assert sheet.cell(6, 7).value == '=IFERROR(MIN(G2:G3),"")'
    assert sheet.cell(7, 7).value == "=COUNT(G2:G3)"

    # 樣式：粗體、平均列數字格式
    assert sheet.cell(4, 1).font.bold is True
    assert sheet.cell(4, 7).number_format == "0.00"
    workbook.close()


def test_create_grade_excel_worksheet_and_workshop_columns(excel_service, db, tmp_path):
    """總覽含學習單欄(col5)與 AI Workshop 欄(col9)；另有學習單分頁、考試分頁含 AI Workshop"""
    from grade_tui.services.grade import GradeService

    gs = GradeService(db)
    ws = gs.create_assignment(1, "學習單一", 100.0)
    db.execute("UPDATE assignments SET category='worksheet' WHERE id=?", (ws.id,))
    gs.record_assignment_score(ws.id, 1, 88.0, 1)
    hw = gs.create_assignment(1, "作業一", 100.0)
    gs.record_assignment_score(hw.id, 1, 77.0, 1)
    workshop = gs.create_exam(1, "AI Workshop", "workshop", 100.0)
    gs.record_exam_score(workshop.id, 1, 66.0, 1)

    excel_path = tmp_path / "ws_wk.xlsx"
    result = excel_service.create_grade_excel(1, excel_path)
    assert result["assignments_count"] == 1
    assert result["worksheets_count"] == 1

    workbook = openpyxl.load_workbook(excel_path)
    ov = workbook["總覽"]
    # 學習單/作業平均 → 跨表參照公式（各 1 項 → 平均在 E）；AI Workshop 為原始考試值
    assert ov.cell(1, 5).value == "學習單" and ov.cell(2, 5).value == "='學習單'!E2"
    assert ov.cell(1, 6).value == "作業平均" and ov.cell(2, 6).value == "='作業'!E2"
    assert ov.cell(1, 9).value == "AI Workshop" and ov.cell(2, 9).value == 66.0

    # 學習單分頁存在且列出該項（原始分數仍為值）
    assert "學習單" in workbook.sheetnames
    assert workbook["學習單"].cell(1, 4).value == "學習單一"
    assert workbook["學習單"].cell(2, 4).value == 88.0

    # 作業分頁只列作業類
    assert workbook["作業"].cell(1, 4).value == "作業一"

    # 考試分頁含 AI Workshop 欄
    assert workbook["考試"].cell(1, 6).value == "AI Workshop"
    assert workbook["考試"].cell(2, 6).value == 66.0
    workbook.close()


def test_create_grade_excel_empty_class_no_crash(excel_service, db, tmp_path):
    """空班級（0 學生）仍產生 7 張工作表且不報錯（區間公式/條件式格式以 if students 跳過）"""
    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES ('空班', 2026, 2, 1)"
    )

    excel_path = tmp_path / "empty.xlsx"
    result = excel_service.create_grade_excel(2, excel_path)
    assert result["exported_count"] == 0

    workbook = openpyxl.load_workbook(excel_path)
    assert len(workbook.sheetnames) == 7
    assert workbook["總覽"].cell(2, 1).value is None  # 無資料列
    workbook.close()
