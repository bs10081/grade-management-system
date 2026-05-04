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

    # 驗證工作表數量和名稱
    assert len(workbook.sheetnames) == 4
    assert "總覽" in workbook.sheetnames
    assert "平時成績" in workbook.sheetnames
    assert "作業" in workbook.sheetnames
    assert "考試" in workbook.sheetnames

    # === 驗證總覽工作表 ===
    sheet_overview = workbook["總覽"]
    assert sheet_overview.cell(1, 1).value == "學號"
    assert sheet_overview.cell(1, 4).value == "平時總分"
    assert sheet_overview.cell(1, 5).value == "作業平均"
    assert sheet_overview.cell(1, 8).value == "學期成績"

    # 驗證學生資料
    assert sheet_overview.cell(2, 1).value == "113213001"
    assert sheet_overview.cell(2, 3).value == "測試學生"
    assert sheet_overview.cell(2, 4).value == 8.0  # 平時總分 (5+3)
    assert sheet_overview.cell(2, 5).value == 95.0  # 作業平均
    assert sheet_overview.cell(2, 6).value == 85.0  # 期中考
    assert sheet_overview.cell(2, 7).value == 90.0  # 期末考

    # 驗證學期成績計算
    # (8*10 + 95*30 + 85*30 + 90*30) / 100 = (80 + 2850 + 2550 + 2700) / 100 = 81.8
    expected_semester = (8.0 * 10.0 + 95.0 * 30.0 + 85.0 * 30.0 + 90.0 * 30.0) / 100.0
    assert abs(sheet_overview.cell(2, 8).value - expected_semester) < 0.01

    # === 驗證平時成績工作表 ===
    sheet_daily = workbook["平時成績"]
    assert sheet_daily.cell(1, 1).value == "學號"
    assert sheet_daily.cell(1, 4).value == "2/24"
    assert sheet_daily.cell(1, 5).value == "3/3"
    assert sheet_daily.cell(1, 6).value == "總分"

    assert sheet_daily.cell(2, 1).value == "113213001"
    assert sheet_daily.cell(2, 4).value == 5.0  # 2/24
    assert sheet_daily.cell(2, 5).value == 3.0  # 3/3
    assert sheet_daily.cell(2, 6).value == 8.0  # 總分

    # === 驗證作業工作表 ===
    sheet_assignments = workbook["作業"]
    assert sheet_assignments.cell(1, 1).value == "學號"
    assert sheet_assignments.cell(1, 4).value == "測試作業"
    assert sheet_assignments.cell(1, 5).value == "平均"

    assert sheet_assignments.cell(2, 1).value == "113213001"
    assert sheet_assignments.cell(2, 4).value == 95.0  # 測試作業
    assert sheet_assignments.cell(2, 5).value == 95.0  # 平均

    # === 驗證考試工作表 ===
    sheet_exams = workbook["考試"]
    assert sheet_exams.cell(1, 1).value == "學號"
    assert sheet_exams.cell(1, 4).value == "期中考"
    assert sheet_exams.cell(1, 5).value == "期末考"

    assert sheet_exams.cell(2, 1).value == "113213001"
    assert sheet_exams.cell(2, 4).value == 85.0  # 期中考
    assert sheet_exams.cell(2, 5).value == 90.0  # 期末考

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

    assert sheet_overview.cell(2, 6).value == 101.0
    assert sheet_exams.cell(2, 4).value == 101.0

    expected_semester = (
        8.0 * 10.0 +
        95.0 * 30.0 +
        (101.0 / 120.0 * 100.0) * 30.0 +
        90.0 * 30.0
    ) / 100.0
    assert abs(sheet_overview.cell(2, 8).value - expected_semester) < 0.01

    workbook.close()
