"""
班級相關服務
"""
from datetime import date, datetime
from typing import Optional

from ..database.connection import DatabaseConnection, get_db
from ..database.models import Class


class ClassService:
    """班級服務"""

    # update_semester_config() 允許更新的欄位白名單
    _ALLOWED_UPDATE_FIELDS: frozenset[str] = frozenset({
        "semester_start_date", "total_weeks", "midterm_max_score", "final_max_score", "updated_at"
    })

    def __init__(self, db: Optional[DatabaseConnection] = None):
        """
        初始化班級服務

        Args:
            db: 資料庫連線（可選，預設使用全域連線）
        """
        self.db = db or get_db()

    def list_classes(self) -> list[Class]:
        """列出所有班級，依學年/學期倒序排列。"""
        rows = self.db.fetchall(
            "SELECT * FROM classes ORDER BY year DESC, semester DESC, id"
        )
        return [self._row_to_class(row) for row in rows]

    def get_current_class_id(self) -> Optional[int]:
        """從 settings 取得目前選擇的班級 ID。"""
        row = self.db.fetchone(
            "SELECT value FROM settings WHERE key = 'current_class_id'"
        )
        if row and row["value"]:
            try:
                return int(row["value"])
            except (ValueError, TypeError):
                return None
        return None

    def save_current_class_id(self, class_id: int) -> None:
        """將目前選擇的班級 ID 持久化到 settings。"""
        self.db.execute(
            """
            INSERT INTO settings (key, value, description)
            VALUES ('current_class_id', ?, '當前選擇的班級 ID')
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (str(class_id),)
        )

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

        # 只允許白名單欄位進入 SQL（防止欄位名稱誤用）
        for clause in updates:
            field = clause.split("=")[0].strip()
            assert field in self._ALLOWED_UPDATE_FIELDS, f"Unexpected field: {field}"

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

    def lock_semester(self, class_id: int, user_id: int) -> Class:
        """結算並鎖定學期，鎖定後所有成績寫入都會被擋下。"""
        if not self.get_class(class_id):
            raise ValueError(f"Class {class_id} does not exist")
        with self.db.transaction():
            self.db.execute(
                """
                UPDATE classes
                SET is_locked = 1, locked_at = CURRENT_TIMESTAMP,
                    locked_by = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (user_id, class_id),
            )
        cls = self.get_class(class_id)
        if not cls:
            raise ValueError(f"Class {class_id} does not exist")
        return cls

    def unlock_semester(self, class_id: int) -> Class:
        """解除學期鎖定。"""
        if not self.get_class(class_id):
            raise ValueError(f"Class {class_id} does not exist")
        with self.db.transaction():
            self.db.execute(
                """
                UPDATE classes
                SET is_locked = 0, locked_at = NULL,
                    locked_by = NULL, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (class_id,),
            )
        cls = self.get_class(class_id)
        if not cls:
            raise ValueError(f"Class {class_id} does not exist")
        return cls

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
            is_locked=bool(row["is_locked"]) if row["is_locked"] is not None else False,
            locked_at=datetime.fromisoformat(row["locked_at"]) if row["locked_at"] else None,
            locked_by=row["locked_by"],
            created_by=row["created_by"],
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )

    def _validate_exam_max_score(self, exam_name: str, max_score: float) -> float:
        """驗證考試滿分設定（0 < score <= 10000，四捨五入到小數第 2 位）。"""
        score = round(float(max_score), 2)
        if score <= 0:
            raise ValueError(f"{exam_name}滿分必須大於 0")
        if score > 10000:
            raise ValueError(f"{exam_name}滿分不能超過 10000")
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
