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
        total_weeks: Optional[int] = None
    ) -> Class:
        """
        更新學期設定

        Args:
            class_id: 班級 ID
            semester_start_date: 學期開始日期
            total_weeks: 總週數（16 或 18）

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

        if not updates:
            raise ValueError("至少需要更新一個欄位")

        updates.append("updated_at = CURRENT_TIMESTAMP")
        params.append(class_id)

        sql = f"""
            UPDATE classes
            SET {', '.join(updates)}
            WHERE id = ?
        """

        cursor = self.db.execute(sql, tuple(params))
        if cursor.rowcount == 0:
            raise ValueError(f"Class {class_id} does not exist")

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
            created_by=row["created_by"],
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )
