"""
Excel 匯入/匯出服務
"""
from pathlib import Path
from typing import Optional
from datetime import datetime
import openpyxl

from ..database.connection import DatabaseConnection, get_db
from ..database.models import Student, Class, User
from .student import StudentService
from .grade import GradeService


class ExcelService:
    """Excel 匯入/匯出服務"""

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
        workbook = openpyxl.load_workbook(excel_path)
        sheet = workbook.active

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
                # 檢查學生是否已存在
                existing = self.student_service.get_student_by_student_id(student_id)

                if existing:
                    # 學生已存在，確保在班級中
                    student_db_id = existing.id
                else:
                    # 建立新學生
                    new_student = self.student_service.create_student(
                        student_id=student_id,
                        name=name,
                        department=department
                    )
                    student_db_id = new_student.id

                # 將學生加入班級（如果還不在的話）
                try:
                    self.student_service.add_student_to_class(class_id, student_db_id)
                except Exception:
                    # 可能已經在班級中，忽略錯誤
                    pass

                success_count += 1

            except Exception as e:
                print(f"匯入失敗: {student_id} {name} - {e}")
                fail_count += 1

        workbook.close()
        return success_count, fail_count

    def export_to_excel(
        self,
        excel_path: Path,
        class_id: int,
        start_row: int = 11
    ) -> int:
        """
        匯出成績到 Excel

        Args:
            excel_path: Excel 檔案路徑
            class_id: 班級 ID
            start_row: 起始列（預設 11）

        Returns:
            匯出學生數量
        """
        # 取得班級所有學生
        students = self.student_service.get_class_students(class_id)

        # 載入 Excel
        workbook = openpyxl.load_workbook(excel_path)
        sheet = workbook.active

        # 取得權重
        weights = self.grade_service.get_class_weights(class_id)

        export_count = 0
        current_row = start_row

        for student in students:
            # 取得成績
            interaction_score = self.grade_service.get_student_interaction_score(
                class_id, student.id
            )
            assignment_score = self.grade_service.get_student_assignment_average(
                class_id, student.id
            )

            # TODO: 取得期中、期末成績（需要先知道考試 ID）

            # 寫入 Excel
            sheet.cell(current_row, 1, student.department)
            sheet.cell(current_row, 2, student.student_id)
            sheet.cell(current_row, 3, student.name)

            # 寫入互動分數到平均欄位（暫時）
            sheet.cell(current_row, 22, interaction_score)

            # TODO: 寫入考試成績和總成績

            current_row += 1
            export_count += 1

        # 儲存
        workbook.save(excel_path)
        workbook.close()

        return export_count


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
            created_by=class_row["created_by"],
            created_at=datetime.fromisoformat(class_row["created_at"]),
            updated_at=datetime.fromisoformat(class_row["updated_at"])
        )

    # 設定預設權重
    grade_service = GradeService(db)
    grade_service.set_grade_weight(cls.id, "interaction", 10.0)
    grade_service.set_grade_weight(cls.id, "assignment", 30.0)
    grade_service.set_grade_weight(cls.id, "midterm", 30.0)
    grade_service.set_grade_weight(cls.id, "final", 30.0)

    # 更新設定
    db.execute(
        "UPDATE settings SET value = ? WHERE key = 'current_class_id'",
        (str(cls.id),)
    )

    return user, cls
