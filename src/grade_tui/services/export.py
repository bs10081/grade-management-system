"""
Excel 匯入/匯出服務
"""
import logging
from pathlib import Path
from typing import Optional
from datetime import datetime, date
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import shutil
import sqlite3

logger = logging.getLogger(__name__)

_MAX_EXCEL_BYTES = 50 * 1024 * 1024  # 50 MB

# 報表標示樣式（一律 8 碼 ARGB，避免 openpyxl 對 6 碼字串的正規化歧義）
FAIL_FONT = Font(color="FFFF0000")          # 不及格紅字
MISSING_FILL = PatternFill(                  # 未繳交黃底
    start_color="FFFFF2CC", end_color="FFFFF2CC", fill_type="solid"
)
ABSENT_FILL = PatternFill(                   # 缺考紅底
    start_color="FFFFC7CE", end_color="FFFFC7CE", fill_type="solid"
)
ABSENT_FONT = Font(color="FF9C0006")         # 缺考深紅字（Excel 標準 bad 配色）
STATS_FONT = Font(bold=True)
STATS_TOP_BORDER = Border(top=Side(style="thin"))

from ..database.connection import DatabaseConnection, get_db
from ..database.models import Student, Class, User
from .student import StudentService
from .grade import GradeService


class ExcelService:
    """Excel 匯入/匯出服務"""

    # Excel 欄位定義
    COL_DEPARTMENT = 1    # A
    COL_STUDENT_ID = 2    # B
    COL_NAME = 3          # C
    COL_INTERACTION = 22  # V
    COL_MIDTERM = 23      # W
    COL_FINAL = 24        # X
    COL_TOTAL = 25        # Y

    def __init__(self, db: Optional[DatabaseConnection] = None):
        """
        初始化 Excel 服務

        Args:
            db: 資料庫連線（可選，預設使用全域連線）
        """
        self.db = db or get_db()
        self.student_service = StudentService(db)
        self.grade_service = GradeService(db)

    def import_from_excel(
        self,
        excel_path: Path,
        class_id: int,
        start_row: int = 11
    ) -> tuple[int, int]:
        """
        從 Excel 匯入學生資料

        Args:
            excel_path: Excel 檔案路徑
            class_id: 班級 ID
            start_row: 起始列（預設 11）

        Returns:
            (成功匯入數量, 失敗數量)
        """
        self._validate_excel_path(excel_path)
        workbook = openpyxl.load_workbook(excel_path)
        sheet = workbook.active

        class_row = self.db.fetchone(
            "SELECT id FROM classes WHERE id = ?",
            (class_id,)
        )
        if not class_row:
            workbook.close()
            raise ValueError(f"Class {class_id} does not exist")

        success_count = 0
        fail_count = 0

        for row in sheet.iter_rows(min_row=start_row, values_only=True):
            # 欄位: 0=班級, 1=學號, 2=姓名, ...
            if not row or not row[1]:  # 沒有學號就跳過
                continue

            department = str(row[0]).strip() if row[0] else ""
            student_id = str(row[1]).strip()
            name = str(row[2]).strip() if row[2] else ""

            # 驗證學號格式（9位數字）
            if not student_id or len(student_id) != 9 or not student_id.isdigit():
                fail_count += 1
                continue

            try:
                with self.db.transaction():
                    # 檢查學生是否已存在
                    existing = self.student_service.get_student_by_student_id(student_id)

                    if existing:
                        student_db_id = existing.id
                    else:
                        new_student = self.student_service.create_student(
                            student_id=student_id,
                            name=name,
                            department=department
                        )
                        student_db_id = new_student.id

                    try:
                        self.student_service.add_student_to_class(class_id, student_db_id)
                    except sqlite3.IntegrityError as exc:
                        enrollment = self.db.fetchone(
                            """
                            SELECT 1
                            FROM class_students
                            WHERE class_id = ? AND student_id = ?
                            """,
                            (class_id, student_db_id)
                        )
                        if not enrollment:
                            raise exc

                success_count += 1

            except Exception as e:
                logger.error("匯入學生失敗 student_id=%s name=%s: %s", student_id, name, e, exc_info=True)
                print(f"匯入失敗（第 {success_count + fail_count + 1} 筆）：請確認資料格式")
                fail_count += 1

        workbook.close()
        return success_count, fail_count

    @staticmethod
    def _validate_excel_path(excel_path: Path) -> None:
        """驗證 Excel 檔案路徑的安全性。"""
        resolved = Path(excel_path).resolve()
        if resolved.suffix.lower() != ".xlsx":
            raise ValueError(f"只接受 .xlsx 檔案，收到：{resolved.suffix}")
        if not resolved.exists():
            raise FileNotFoundError(f"找不到檔案：{resolved}")
        size = resolved.stat().st_size
        if size > _MAX_EXCEL_BYTES:
            raise ValueError(f"檔案過大（{size // 1024 // 1024} MB），上限為 50 MB")

    def backup_excel(self, excel_path: Path) -> Path:
        """
        備份 Excel 檔案

        Args:
            excel_path: Excel 檔案路徑

        Returns:
            備份檔案路徑

        Raises:
            FileNotFoundError: 檔案不存在
        """
        if not excel_path.exists():
            raise FileNotFoundError(f"檔案不存在: {excel_path}")

        # 建立備份檔名（包含時間戳）
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_name = f"{excel_path.stem}_backup_{timestamp}{excel_path.suffix}"
        backup_path = excel_path.parent / backup_name

        # 複製檔案
        shutil.copy2(excel_path, backup_path)

        return backup_path

    def _calculate_semester_score(
        self,
        class_id: int,
        student_db_id: int,
        weights: dict[str, float]
    ) -> Optional[float]:
        """以統一公式（StudentGradeSummary.with_total）計算學期總成績。"""
        summary = self.grade_service.get_student_grade_summary(class_id, student_db_id)
        if summary is None:
            return None
        return summary.with_total(weights).total_score

    def export_to_excel(
        self,
        excel_path: Path,
        class_id: int,
        start_row: int = 11
    ) -> dict:
        """
        匯出成績到 Excel

        Args:
            excel_path: Excel 檔案路徑
            class_id: 班級 ID
            start_row: 起始列（預設 11）

        Returns:
            匯出結果字典 {
                "exported_count": 成功匯出數量,
                "skipped_count": 跳過數量,
                "backup_path": 備份檔案路徑
            }
        """
        # 1. 先備份 Excel 檔案
        backup_path = self.backup_excel(excel_path)

        # 2. 取得班級所有學生
        students = self.student_service.get_class_students(class_id)

        # 3. 載入 Excel
        workbook = openpyxl.load_workbook(excel_path)

        try:
            sheet = workbook.active

            # 4. 取得權重
            weights = self.grade_service.get_class_weights(class_id)

            # 5. 建立學號到列號的映射（掃描 Excel 中的學號）
            student_id_to_row = {}
            max_scan_rows = start_row + 1000  # 設定合理的上限，避免掃描過多空白列
            scan_limit = min(sheet.max_row + 1, max_scan_rows)

            for row_idx in range(start_row, scan_limit):
                student_id_cell = sheet.cell(row_idx, self.COL_STUDENT_ID).value
                if student_id_cell:
                    student_id_str = str(student_id_cell).strip()
                    # 基本驗證：學號應該是 9 位數字
                    if student_id_str and len(student_id_str) == 9 and student_id_str.isdigit():
                        student_id_to_row[student_id_str] = row_idx

            exported_count = 0
            skipped_count = 0

            # 6. 遍歷資料庫中的學生，匹配並寫入成績
            for student in students:
                # 根據學號匹配 Excel 中的列
                if student.student_id not in student_id_to_row:
                    skipped_count += 1
                    continue

                row_idx = student_id_to_row[student.student_id]

                # 取得各項成績
                interaction_score = self.grade_service.get_student_interaction_score(
                    class_id, student.id
                )
                midterm_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "midterm"
                )
                final_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "final"
                )

                # 寫入 Excel；缺成績時清空儲存格，避免殘留範本舊值
                # （openpyxl 的 cell(row, col, None) 不會清值，須明確指定 .value）
                sheet.cell(row_idx, self.COL_INTERACTION).value = interaction_score
                sheet.cell(row_idx, self.COL_MIDTERM).value = (
                    midterm_result.score if midterm_result is not None else None
                )
                sheet.cell(row_idx, self.COL_FINAL).value = (
                    final_result.score if final_result is not None else None
                )

                # 學期總成績（統一公式：缺考計 0、班上沒有的項目不計權重）
                total_score = self._calculate_semester_score(
                    class_id, student.id, weights
                )
                sheet.cell(row_idx, self.COL_TOTAL).value = (
                    round(total_score, 2) if total_score is not None else None
                )

                exported_count += 1

            # 7. 儲存
            workbook.save(excel_path)
        finally:
            # 確保檔案被關閉
            workbook.close()

        return {
            "exported_count": exported_count,
            "skipped_count": skipped_count,
            "backup_path": backup_path
        }


    def create_grade_excel(
        self,
        class_id: int,
        excel_path: Optional[Path] = None
    ) -> dict:
        """
        建立自訂格式的成績 Excel 檔案（多工作表版本）

        Args:
            class_id: 班級 ID
            excel_path: Excel 檔案路徑（可選，預設從設定取得或使用專案目錄）

        Returns:
            匯出結果字典 {
                "exported_count": 成功匯出數量,
                "excel_path": Excel 檔案路徑,
                "dates_count": 日期欄位數量,
                "assignments_count": 作業欄位數量
            }
        """
        # 1. 決定儲存路徑
        if excel_path is None:
            # 從設定取得路徑
            setting_row = self.db.fetchone(
                "SELECT value FROM settings WHERE key = 'excel_export_path'"
            )
            setting_path = setting_row["value"] if setting_row else ""

            if setting_path:
                excel_path = Path(setting_path).expanduser().resolve()
            else:
                # 預設: 專案目錄
                excel_path = Path.cwd() / "grades_export.xlsx"

        # 確保目錄存在
        excel_path.parent.mkdir(parents=True, exist_ok=True)

        # 2. 取得所有學生
        students = self.student_service.get_class_students(class_id)

        # 3. 取得所有日期和作業（依 category 分作業 / 學習單）
        interaction_dates = self.grade_service.get_interaction_dates(class_id)
        assignments = self.grade_service.get_class_assignments(class_id)
        assignment_items = [a for a in assignments if a.category == "assignment"]
        worksheet_items = [a for a in assignments if a.category == "worksheet"]

        # 4. 取得權重
        weights = self.grade_service.get_class_weights(class_id)

        # 5. 建立新的 Excel 工作簿
        workbook = openpyxl.Workbook()

        try:
            # === Sheet 1: 總覽 ===
            sheet_overview = workbook.active
            sheet_overview.title = "總覽"

            # 表頭（學習單置於平時總分與作業平均之間；AI Workshop 置於期末考後）
            headers_overview = [
                "學號", "系級", "姓名",
                "平時總分", "學習單", "作業平均",
                "期中考", "期末考", "AI Workshop", "學期成績",
            ]
            for col_idx, header in enumerate(headers_overview, start=1):
                sheet_overview.cell(1, col_idx, header)

            # 班上是否有各考試（決定空白成績顯示「缺考」與否）
            midterm_exam = self.grade_service.get_latest_exam(class_id, "midterm")
            final_exam = self.grade_service.get_latest_exam(class_id, "final")
            workshop_exam = self.grade_service.get_latest_exam(class_id, "workshop")

            # 累積各欄數值供底部統計列使用（col 4-10，只收數字）
            stats_values: dict[int, list[float]] = {col: [] for col in range(4, 11)}

            # 學生資料
            for row_idx, student in enumerate(students, start=2):
                # 平時總分
                interaction_total = self.grade_service.get_student_interaction_score(
                    class_id, student.id
                )
                # 學習單平均
                worksheet_avg = self.grade_service.get_student_assignment_average(
                    class_id, student.id, category="worksheet"
                )
                # 作業平均（只計作業類）
                assignment_avg = self.grade_service.get_student_assignment_average(
                    class_id, student.id, category="assignment"
                )
                # 期中考 / 期末考 / AI Workshop
                midterm_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "midterm"
                )
                final_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "final"
                )
                workshop_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "workshop"
                )

                semester_score = self._calculate_semester_score(
                    class_id, student.id, weights
                )

                # 寫入資料
                sheet_overview.cell(row_idx, 1, student.student_id)
                sheet_overview.cell(row_idx, 2, student.department)
                sheet_overview.cell(row_idx, 3, student.name)

                sheet_overview.cell(row_idx, 4, round(interaction_total, 2))
                stats_values[4].append(interaction_total)

                if worksheet_avg is not None:
                    sheet_overview.cell(row_idx, 5, round(worksheet_avg, 2))
                    stats_values[5].append(worksheet_avg)

                if assignment_avg is not None:
                    sheet_overview.cell(row_idx, 6, round(assignment_avg, 2))
                    stats_values[6].append(assignment_avg)

                self._write_exam_cell(
                    sheet_overview.cell(row_idx, 7), midterm_result, midterm_exam
                )
                if midterm_result is not None:
                    stats_values[7].append(midterm_result.score)

                self._write_exam_cell(
                    sheet_overview.cell(row_idx, 8), final_result, final_exam
                )
                if final_result is not None:
                    stats_values[8].append(final_result.score)

                self._write_exam_cell(
                    sheet_overview.cell(row_idx, 9), workshop_result, workshop_exam
                )
                if workshop_result is not None:
                    stats_values[9].append(workshop_result.score)

                if semester_score is not None:
                    cell = sheet_overview.cell(row_idx, 10, round(semester_score, 2))
                    if semester_score < 60:
                        cell.font = FAIL_FONT
                    stats_values[10].append(semester_score)

            # 底部統計列（平均/最高/最低/有成績人數）
            self._append_overview_statistics(
                sheet_overview, len(students), stats_values
            )

            # === Sheet 2: 平時成績 ===
            sheet_daily = workbook.create_sheet("平時成績")

            # 表頭
            col_idx = 1
            sheet_daily.cell(1, col_idx, "學號")
            col_idx += 1
            sheet_daily.cell(1, col_idx, "系級")
            col_idx += 1
            sheet_daily.cell(1, col_idx, "姓名")
            col_idx += 1

            for interaction_date in interaction_dates:
                date_str = f"{interaction_date.month}/{interaction_date.day}"
                sheet_daily.cell(1, col_idx, date_str)
                col_idx += 1

            sheet_daily.cell(1, col_idx, "總分")

            # 學生資料
            for row_idx, student in enumerate(students, start=2):
                col_idx = 1
                sheet_daily.cell(row_idx, col_idx, student.student_id)
                col_idx += 1
                sheet_daily.cell(row_idx, col_idx, student.department)
                col_idx += 1
                sheet_daily.cell(row_idx, col_idx, student.name)
                col_idx += 1

                daily_interactions = self.grade_service.get_student_daily_interactions(
                    class_id, student.id
                )
                for interaction_date in interaction_dates:
                    # 有記錄就寫入（含 0 分），沒記錄留白以便區分
                    if interaction_date in daily_interactions:
                        sheet_daily.cell(row_idx, col_idx, daily_interactions[interaction_date])
                    col_idx += 1

                interaction_total = self.grade_service.get_student_interaction_score(
                    class_id, student.id
                )
                sheet_daily.cell(row_idx, col_idx, round(interaction_total, 2))

            # === Sheet 3: 作業（只列作業類）===
            sheet_assignments = self._write_assignment_category_sheet(
                workbook, "作業", students, class_id, assignment_items, "assignment"
            )

            # === Sheet 3b: 學習單（只列學習單類）===
            sheet_worksheets = self._write_assignment_category_sheet(
                workbook, "學習單", students, class_id, worksheet_items, "worksheet"
            )

            # === Sheet 4: 考試（期中 / 期末 / AI Workshop）===
            sheet_exams = workbook.create_sheet("考試")

            # 表頭
            headers_exams = ["學號", "系級", "姓名", "期中考", "期末考", "AI Workshop"]
            for col_idx, header in enumerate(headers_exams, start=1):
                sheet_exams.cell(1, col_idx, header)

            # 學生資料
            for row_idx, student in enumerate(students, start=2):
                sheet_exams.cell(row_idx, 1, student.student_id)
                sheet_exams.cell(row_idx, 2, student.department)
                sheet_exams.cell(row_idx, 3, student.name)

                midterm_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "midterm"
                )
                self._write_exam_cell(
                    sheet_exams.cell(row_idx, 4), midterm_result, midterm_exam
                )

                final_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "final"
                )
                self._write_exam_cell(
                    sheet_exams.cell(row_idx, 5), final_result, final_exam
                )

                workshop_result = self.grade_service.get_student_exam_result(
                    class_id, student.id, "workshop"
                )
                self._write_exam_cell(
                    sheet_exams.cell(row_idx, 6), workshop_result, workshop_exam
                )

            # === Sheet 5: 出缺席 ===
            sheet_attendance = workbook.create_sheet("出缺席")

            headers_attendance = ["學號", "系級", "姓名", "缺席次數", "遲到次數"]
            for col_idx, header in enumerate(headers_attendance, start=1):
                sheet_attendance.cell(1, col_idx, header)

            for row_idx, student in enumerate(students, start=2):
                attendance = self.grade_service.get_student_attendance(
                    class_id, student.id
                )
                sheet_attendance.cell(row_idx, 1, student.student_id)
                sheet_attendance.cell(row_idx, 2, student.department)
                sheet_attendance.cell(row_idx, 3, student.name)
                sheet_attendance.cell(row_idx, 4, attendance["absent_count"])
                sheet_attendance.cell(row_idx, 5, attendance["late_count"])

            # 套用基本樣式（粗體表頭、欄寬、凍結窗格）
            for worksheet in (
                sheet_overview, sheet_daily, sheet_assignments,
                sheet_worksheets, sheet_exams, sheet_attendance,
            ):
                self._style_grade_sheet(worksheet)

            # 儲存檔案
            workbook.save(excel_path)

        finally:
            # 確保工作簿被關閉
            workbook.close()

        return {
            "exported_count": len(students),
            "excel_path": excel_path,
            "dates_count": len(interaction_dates),
            "assignments_count": len(assignment_items),
            "worksheets_count": len(worksheet_items),
        }

    def _write_assignment_category_sheet(
        self, workbook, title, students, class_id, items, category
    ):
        """建立一張作業/學習單分頁：逐項分數（未繳標黃底）＋該類別平均。"""
        sheet = workbook.create_sheet(title)

        headers = ["學號", "系級", "姓名"] + [a.name for a in items] + ["平均"]
        for col_idx, header in enumerate(headers, start=1):
            sheet.cell(1, col_idx, header)

        for row_idx, student in enumerate(students, start=2):
            sheet.cell(row_idx, 1, student.student_id)
            sheet.cell(row_idx, 2, student.department)
            sheet.cell(row_idx, 3, student.name)

            scores = self.grade_service.get_student_assignment_scores(
                class_id, student.id
            )
            col_idx = 4
            for a in items:
                score = scores.get(a.name)
                if score is not None:
                    # 0 分是有記錄的成績，照數字顯示，不標未繳
                    sheet.cell(row_idx, col_idx, score)
                else:
                    cell = sheet.cell(row_idx, col_idx, "未繳")
                    cell.fill = MISSING_FILL
                col_idx += 1

            avg = self.grade_service.get_student_assignment_average(
                class_id, student.id, category=category
            )
            if avg is not None:
                sheet.cell(row_idx, col_idx, round(avg, 2))

        return sheet

    # 個別考試的及格線：原始分數 < 此值標紅字（不論滿分多少）。
    # 注意：學期總成績仍以百分制加權計算，故高滿分考試可能「個別及格、卻拉低總分」。
    EXAM_PASS_SCORE = 60

    @staticmethod
    def _write_exam_cell(cell, result, exam) -> None:
        """寫入考試成績儲存格：原始分數不及格標紅字；班上有考試但無成績標「缺考」紅底。"""
        if result is not None:
            cell.value = round(result.score, 2)
            if result.score < ExcelService.EXAM_PASS_SCORE:
                cell.font = FAIL_FONT
        elif exam is not None:
            cell.value = "缺考"
            cell.fill = ABSENT_FILL
            cell.font = ABSENT_FONT
        # 班上沒有該考試 → 留白

    @staticmethod
    def _append_overview_statistics(
        sheet,
        data_row_count: int,
        stats_values: dict[int, list[float]]
    ) -> None:
        """在總覽資料列下方加 平均/最高/最低/有成績人數 統計列（粗體、頂部框線）。"""
        stats_rows = [
            ("平均", lambda values: round(sum(values) / len(values), 2)),
            ("最高", lambda values: round(max(values), 2)),
            ("最低", lambda values: round(min(values), 2)),
            ("有成績人數", len),
        ]

        start_row = data_row_count + 2  # 資料佔 row 2 ~ N+1，統計緊接其後
        for offset, (label, aggregate) in enumerate(stats_rows):
            row_idx = start_row + offset
            sheet.cell(row_idx, 1, label)
            for col, values in stats_values.items():
                if values:
                    cell = sheet.cell(row_idx, col, aggregate(values))
                    if label == "平均":
                        cell.number_format = "0.00"
            for col in range(1, 11):
                cell = sheet.cell(row_idx, col)
                cell.font = STATS_FONT
                if offset == 0:
                    cell.border = STATS_TOP_BORDER

    @staticmethod
    def _style_grade_sheet(sheet) -> None:
        """套用粗體表頭、底色、欄寬與凍結窗格等基本樣式。"""
        header_font = Font(bold=True, color="FFFFFF")
        header_fill = PatternFill(
            start_color="4472C4", end_color="4472C4", fill_type="solid"
        )
        for cell in sheet[1]:
            if cell.value is not None:
                cell.font = header_font
                cell.fill = header_fill
                cell.alignment = Alignment(horizontal="center", vertical="center")

        # 學號/系級/姓名欄較寬，其餘成績欄統一寬度
        widths = {1: 12, 2: 14, 3: 10}
        for col_idx in range(1, sheet.max_column + 1):
            letter = get_column_letter(col_idx)
            sheet.column_dimensions[letter].width = widths.get(col_idx, 9)

        # 凍結表頭列與學號/系級/姓名三欄
        sheet.freeze_panes = "D2"


def initialize_default_data(db: Optional[DatabaseConnection] = None) -> tuple[User, Class]:
    """
    初始化預設資料（使用者、班級）

    Args:
        db: 資料庫連線（可選）

    Returns:
        (預設使用者, 預設班級)
    """
    db = db or get_db()

    # 建立預設使用者
    existing_user = db.fetchone("SELECT * FROM users WHERE username = 'teacher'")

    if existing_user:
        user = User(
            id=existing_user["id"],
            username=existing_user["username"],
            display_name=existing_user["display_name"],
            role=existing_user["role"],
            created_at=datetime.fromisoformat(existing_user["created_at"]),
            updated_at=datetime.fromisoformat(existing_user["updated_at"])
        )
    else:
        cursor = db.execute(
            """
            INSERT INTO users (username, display_name, role)
            VALUES ('teacher', '教師', 'teacher')
            """
        )
        user_row = db.fetchone("SELECT * FROM users WHERE id = ?", (cursor.lastrowid,))
        user = User(
            id=user_row["id"],
            username=user_row["username"],
            display_name=user_row["display_name"],
            role=user_row["role"],
            created_at=datetime.fromisoformat(user_row["created_at"]),
            updated_at=datetime.fromisoformat(user_row["updated_at"])
        )

    # 建立預設班級
    existing_class = db.fetchone(
        "SELECT * FROM classes WHERE year = 2026 AND semester = 2"
    )

    if existing_class:
        cls = Class(
            id=existing_class["id"],
            name=existing_class["name"],
            year=existing_class["year"],
            semester=existing_class["semester"],
            description=existing_class["description"],
            semester_start_date=date.fromisoformat(existing_class["semester_start_date"]) if existing_class["semester_start_date"] else None,
            total_weeks=existing_class["total_weeks"] or 16,
            midterm_max_score=float(existing_class["midterm_max_score"]) if existing_class["midterm_max_score"] is not None else 100.0,
            final_max_score=float(existing_class["final_max_score"]) if existing_class["final_max_score"] is not None else 100.0,
            is_locked=bool(existing_class["is_locked"]) if existing_class["is_locked"] is not None else False,
            locked_at=datetime.fromisoformat(existing_class["locked_at"]) if existing_class["locked_at"] else None,
            locked_by=existing_class["locked_by"],
            created_by=existing_class["created_by"],
            created_at=datetime.fromisoformat(existing_class["created_at"]),
            updated_at=datetime.fromisoformat(existing_class["updated_at"])
        )
    else:
        cursor = db.execute(
            """
            INSERT INTO classes (name, year, semester, description, created_by)
            VALUES ('管理學', 2026, 2, '2026 春季管理學課程', ?)
            """,
            (user.id,)
        )
        class_row = db.fetchone("SELECT * FROM classes WHERE id = ?", (cursor.lastrowid,))
        cls = Class(
            id=class_row["id"],
            name=class_row["name"],
            year=class_row["year"],
            semester=class_row["semester"],
            description=class_row["description"],
            semester_start_date=date.fromisoformat(class_row["semester_start_date"]) if class_row["semester_start_date"] else None,
            total_weeks=class_row["total_weeks"] or 16,
            midterm_max_score=float(class_row["midterm_max_score"]) if class_row["midterm_max_score"] is not None else 100.0,
            final_max_score=float(class_row["final_max_score"]) if class_row["final_max_score"] is not None else 100.0,
            is_locked=False,
            locked_at=None,
            locked_by=None,
            created_by=class_row["created_by"],
            created_at=datetime.fromisoformat(class_row["created_at"]),
            updated_at=datetime.fromisoformat(class_row["updated_at"])
        )

    # 設定預設權重（僅在尚未設定時，避免重跑匯入腳本覆寫自訂權重）
    grade_service = GradeService(db)
    if not grade_service.get_class_weights(cls.id):
        grade_service.set_grade_weight(cls.id, "interaction", 10.0)
        grade_service.set_grade_weight(cls.id, "assignment", 30.0)
        grade_service.set_grade_weight(cls.id, "midterm", 30.0)
        grade_service.set_grade_weight(cls.id, "final", 30.0)

    # 更新設定
    db.execute(
        """
        INSERT INTO settings (key, value, description, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            description = excluded.description,
            updated_at = CURRENT_TIMESTAMP
        """,
        (
            "current_class_id",
            str(cls.id),
            "當前選擇的班級 ID",
        )
    )

    return user, cls
