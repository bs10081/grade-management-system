"""
資料庫連線管理
"""
import sqlite3
from pathlib import Path
from typing import Optional, Union
from contextlib import contextmanager


class DatabaseConnection:
    """資料庫連線管理器"""

    def __init__(self, db_path: Union[Path, str]):
        """
        初始化資料庫連線

        Args:
            db_path: 資料庫檔案路徑（Path 物件、字串路徑或 ":memory:" 用於測試）
        """
        self.db_path = db_path
        self._connection: Optional[sqlite3.Connection] = None

    def connect(self) -> sqlite3.Connection:
        """
        建立資料庫連線

        Returns:
            資料庫連線物件
        """
        if self._connection is None:
            # 如果不是記憶體資料庫，確保目錄存在
            if self.db_path != ":memory:" and hasattr(self.db_path, 'parent'):
                self.db_path.parent.mkdir(parents=True, exist_ok=True)

            self._connection = sqlite3.connect(
                self.db_path,
                check_same_thread=False,
                isolation_level=None  # autocommit mode
            )
            # 啟用外鍵約束
            self._connection.execute("PRAGMA foreign_keys = ON")
            # Row factory 設定，讓查詢結果可以用欄位名稱存取
            self._connection.row_factory = sqlite3.Row

        return self._connection

    def close(self) -> None:
        """關閉資料庫連線"""
        if self._connection:
            self._connection.close()
            self._connection = None

    def initialize_schema(self) -> None:
        """初始化資料庫結構"""
        schema_path = Path(__file__).parent / "schema.sql"
        with open(schema_path, "r", encoding="utf-8") as f:
            schema_sql = f.read()

        conn = self.connect()
        conn.executescript(schema_sql)
        conn.commit()

    @contextmanager
    def transaction(self):
        """
        交易上下文管理器

        Yields:
            資料庫連線物件
        """
        conn = self.connect()
        try:
            conn.execute("BEGIN")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise

    def execute(self, sql: str, parameters=None):
        """
        執行 SQL 語句

        Args:
            sql: SQL 語句
            parameters: 參數

        Returns:
            Cursor 物件
        """
        conn = self.connect()
        if parameters:
            return conn.execute(sql, parameters)
        return conn.execute(sql)

    def fetchone(self, sql: str, parameters=None) -> Optional[sqlite3.Row]:
        """
        查詢單筆資料

        Args:
            sql: SQL 語句
            parameters: 參數

        Returns:
            查詢結果（單筆）
        """
        cursor = self.execute(sql, parameters)
        return cursor.fetchone()

    def fetchall(self, sql: str, parameters=None) -> list[sqlite3.Row]:
        """
        查詢多筆資料

        Args:
            sql: SQL 語句
            parameters: 參數

        Returns:
            查詢結果列表
        """
        cursor = self.execute(sql, parameters)
        return cursor.fetchall()


# 全域資料庫連線實例
_db_instance: Optional[DatabaseConnection] = None


def get_db(db_path: Optional[Path] = None) -> DatabaseConnection:
    """
    取得資料庫連線實例（單例模式）

    Args:
        db_path: 資料庫檔案路徑（首次呼叫時必須提供）

    Returns:
        資料庫連線實例
    """
    global _db_instance

    if _db_instance is None:
        if db_path is None:
            # 預設路徑
            db_path = Path(__file__).parent.parent.parent.parent / "data" / "grades.db"
        _db_instance = DatabaseConnection(db_path)
        _db_instance.initialize_schema()

    return _db_instance


def close_db() -> None:
    """關閉全域資料庫連線"""
    global _db_instance
    if _db_instance:
        _db_instance.close()
        _db_instance = None
