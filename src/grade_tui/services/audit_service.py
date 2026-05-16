"""
稽核日誌服務

所有對成績、考試、學期設定、分組的寫入操作都透過此服務記錄，
讓每一筆變更都可追溯。
"""
import json
from datetime import datetime
from typing import Any, Optional

from ..database.connection import DatabaseConnection, get_db
from ..database.models import AuditLog


class AuditService:
    """稽核日誌服務"""

    def __init__(self, db: Optional[DatabaseConnection] = None):
        self.db = db or get_db()

    def log(
        self,
        user_id: int,
        action: str,
        table_name: str,
        record_id: int,
        note: Optional[str] = None,
        old_value: Optional[dict[str, Any]] = None,
        new_value: Optional[dict[str, Any]] = None,
    ) -> None:
        """
        寫入一筆稽核記錄。

        Args:
            user_id:    操作者 ID
            action:     'INSERT' | 'UPDATE' | 'DELETE'
            table_name: 被操作的資料表名稱
            record_id:  被操作的記錄 ID
            note:       操作備註（選填）
            old_value:  異動前的值（UPDATE/DELETE 時傳入）
            new_value:  異動後的值（INSERT/UPDATE 時傳入）
        """
        if action not in ("INSERT", "UPDATE", "DELETE"):
            raise ValueError(f"Invalid action: {action}")

        self.db.execute(
            """
            INSERT INTO audit_log
                (table_name, record_id, action, old_value, new_value, changed_by, note)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                table_name,
                record_id,
                action,
                json.dumps(old_value, ensure_ascii=False, default=str) if old_value is not None else None,
                json.dumps(new_value, ensure_ascii=False, default=str) if new_value is not None else None,
                user_id,
                note,
            ),
        )

    def query(
        self,
        table_name: Optional[str] = None,
        action: Optional[str] = None,
        changed_by: Optional[int] = None,
        since: Optional[datetime] = None,
        limit: int = 50,
    ) -> list[AuditLog]:
        """
        查詢稽核日誌。

        Args:
            table_name: 只查詢特定資料表（None 表示全部）
            action:     只查詢特定操作（'INSERT' / 'UPDATE' / 'DELETE'）
            changed_by: 只查詢特定使用者的操作
            since:      只查詢此時間之後的記錄
            limit:      最多回傳幾筆（預設 50，最大 500）
        """
        limit = min(limit, 500)
        conditions: list[str] = []
        params: list[Any] = []

        if table_name:
            conditions.append("table_name = ?")
            params.append(table_name)
        if action:
            if action not in ("INSERT", "UPDATE", "DELETE"):
                raise ValueError(f"Invalid action filter: {action}")
            conditions.append("action = ?")
            params.append(action)
        if changed_by is not None:
            conditions.append("changed_by = ?")
            params.append(changed_by)
        if since is not None:
            conditions.append("changed_at >= ?")
            params.append(since.isoformat())

        where = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        sql = f"SELECT * FROM audit_log {where} ORDER BY changed_at DESC LIMIT ?"
        params.append(limit)

        rows = self.db.fetchall(sql, tuple(params))
        return [self._row_to_audit_log(row) for row in rows]

    @staticmethod
    def _row_to_audit_log(row) -> AuditLog:
        return AuditLog(
            id=row["id"],
            table_name=row["table_name"],
            record_id=row["record_id"],
            action=row["action"],
            old_value=row["old_value"],
            new_value=row["new_value"],
            changed_by=row["changed_by"],
            changed_at=datetime.fromisoformat(row["changed_at"]),
            note=row["note"],
        )
