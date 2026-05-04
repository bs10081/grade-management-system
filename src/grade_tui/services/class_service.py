"""
班級相關服務
"""
from datetime import date, datetime
from typing import Optional

from ..database.connection import DatabaseConnection, get_db
from ..database.models import Class


class ClassService:
    """班級服務"""

    def __init__(self, db: Optional[DatabaseConnection] = None):
        """
        初始化班級服務

        Args:
            db: 資料庫連線（可選，預設使用全域連線）
        """
        self.db = db or get_db()

    def get_class(self, class_id: int) -> Optional[Class]:
        """
        取得班級資訊

        Args:
            class_id: 班級 ID

        Returns:
            班級物件或 None
        """
        sql = "SELECT * FROM classes WHERE id = ?"
        row = self.db.fetchone(sql, (class_id,))

        if not row:
            return None

        return self._row_to_class(row)

    def update_semester_config(
        self,
        class_id: int,
        semester_start_date: Optional[date] = None,
        total_weeks: Optional[int] = None,
        midterm_max_score: Optional[float] = None,
        final_max_score: Optional[float] = None
    ) -> Class:
        """
        更新學期設定

        Args:
            class_id: 班級 ID
            semester_start_date: 學期開始日期
            total_weeks: 總週數（16 或 18）
            midterm_max_score: 期中考滿分
            final_max_score: 期末考滿分

        Returns:
            更新後的班級物件
        """
        if not self.get_class(class_id):
            raise ValueError(f"Class {class_id} does not exist")

        updates = []
        params = []

        if semester_start_date is not None:
            updates.append("semester_start_date = ?")
            params.append(semester_start_date.isoformat())

        if total_weeks is not None:
            if total_weeks not in (16, 18):
                raise ValueError("總週數必須是 16 或 18")
            updates.append("total_weeks = ?")
            params.append(total_weeks)

        if midterm_max_score is not None:
            updates.append("midterm_max_score = ?")
            params.append(self._validate_exam_max_score("期中考", midterm_max_score))

        if final_max_score is not None:
            updates.append("final_max_score = ?")
            params.append(self._validate_exam_max_score("期末考", final_max_score))

        if not updates:
            raise ValueError("至少需要更新一個欄位")

        updates.append("updated_at = CURRENT_TIMESTAMP")
        params.append(class_id)

        sql = f"""
            UPDATE classes
            SET {', '.join(updates)}
            WHERE id = ?
        """

        with self.db.transaction():
            cursor = self.db.execute(sql, tuple(params))
            if cursor.rowcount == 0:
                raise ValueError(f"Class {class_id} does not exist")

            if midterm_max_score is not None:
                self._sync_latest_exam_max_score(
                    class_id,
                    "midterm",
                    self._validate_exam_max_score("期中考", midterm_max_score)
                )

            if final_max_score is not None:
                self._sync_latest_exam_max_score(
                    class_id,
                    "final",
                    self._validate_exam_max_score("期末考", final_max_score)
                )

        # 取得更新後的記錄
        updated_class = self.get_class(class_id)
        if not updated_class:
            raise ValueError(f"Class {class_id} does not exist")

        return updated_class

    def _row_to_class(self, row) -> Class:
        """將資料列轉換為 Class 物件"""
        return Class(
            id=row["id"],
            name=row["name"],
            year=row["year"],
            semester=row["semester"],
            description=row["description"],
            semester_start_date=date.fromisoformat(row["semester_start_date"]) if row["semester_start_date"] else None,
            total_weeks=row["total_weeks"] or 16,
            midterm_max_score=float(row["midterm_max_score"]) if row["midterm_max_score"] is not None else 100.0,
            final_max_score=float(row["final_max_score"]) if row["final_max_score"] is not None else 100.0,
            created_by=row["created_by"],
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )

    def _validate_exam_max_score(self, exam_name: str, max_score: float) -> float:
        """驗證考試滿分設定。"""
        score = float(max_score)
        if score <= 0:
            raise ValueError(f"{exam_name}滿分必須大於 0")
        return score

    def _sync_latest_exam_max_score(self, class_id: int, exam_type: str, max_score: float) -> None:
        """同步更新該班最新一筆同類型考試的滿分。"""
        latest_exam = self.db.fetchone(
            """
            SELECT id
            FROM exams
            WHERE class_id = ? AND exam_type = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """,
            (class_id, exam_type)
        )
        if not latest_exam:
            return

        self.db.execute(
            "UPDATE exams SET max_score = ? WHERE id = ?",
            (max_score, latest_exam["id"])
        )
