"""
資料庫連線管理
"""
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Optional, Union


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

            # isolation_level=None：啟用 autocommit，讓 execute() 不受 Python sqlite3
            # 隱式交易管理干擾，改由 transaction() context manager 以明確的
            # BEGIN/COMMIT/ROLLBACK 控制原子性。兩者搭配使用是刻意設計。
            self._connection = sqlite3.connect(
                self.db_path,
                check_same_thread=False,
                isolation_level=None,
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
        """初始化資料庫結構並套用已追蹤 migration。"""
        self._initialize_base_schema()
        self._ensure_schema_migrations_table()
        self._apply_tracked_migrations()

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

    def _initialize_base_schema(self) -> None:
        """建立目前版本的完整 schema（新資料庫直接得到完整結構）。"""
        schema_path = Path(__file__).parent / "schema.sql"
        with open(schema_path, "r", encoding="utf-8") as f:
            schema_sql = f.read()

        conn = self.connect()
        conn.executescript(schema_sql)
        conn.commit()

    def _ensure_schema_migrations_table(self) -> None:
        """建立 migration 追蹤表。"""
        self.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )

    def _apply_tracked_migrations(self) -> None:
        """套用尚未記錄的 migration。"""
        for version, handler in self._migration_handlers():
            if self._is_migration_applied(version):
                continue

            with self.transaction():
                handler()
                self.execute(
                    """
                    INSERT OR IGNORE INTO schema_migrations (version)
                    VALUES (?)
                    """,
                    (version,)
                )

    def _migration_handlers(self):
        """依序回傳 migration handler。"""
        return (
            ("001_add_semester_config", self._apply_migration_001_add_semester_config),
            ("002_add_groups", self._apply_migration_002_add_groups),
            ("003_add_exam_max_scores", self._apply_migration_003_add_exam_max_scores),
            ("004_add_semester_lock", self._apply_migration_004_add_semester_lock),
            ("005_add_email_log", self._apply_migration_005_add_email_log),
            ("006_add_assignment_category", self._apply_migration_006_add_assignment_category),
            ("007_expand_grade_weight_categories", self._apply_migration_007_expand_grade_weight_categories),
            ("009_add_email_version", self._apply_migration_009_add_email_version),
            ("010_add_assignment_lesson_date", self._apply_migration_010_add_assignment_lesson_date),
            ("011_add_attendance_leave_type", self._apply_migration_011_add_attendance_leave_type),
            ("012_add_student_notes", self._apply_migration_012_add_student_notes),
        )

    def _apply_migration_001_add_semester_config(self) -> None:
        """補上學期設定與週次欄位。"""
        if not self._column_exists("classes", "semester_start_date"):
            self.execute("ALTER TABLE classes ADD COLUMN semester_start_date DATE")

        if not self._column_exists("classes", "total_weeks"):
            self.execute(
                """
                ALTER TABLE classes
                ADD COLUMN total_weeks INTEGER DEFAULT 16
                CHECK(total_weeks IN (16, 18))
                """
            )

        if not self._column_exists("daily_interactions", "week_number"):
            self.execute("ALTER TABLE daily_interactions ADD COLUMN week_number INTEGER")

        if (
            self._column_exists("daily_interactions", "week_number")
            and not self._index_exists("idx_daily_interactions_week")
        ):
            self.execute(
                """
                CREATE INDEX idx_daily_interactions_week
                    ON daily_interactions(class_id, week_number)
                """
            )

    def _apply_migration_002_add_groups(self) -> None:
        """補上 Season AI Workflow 分組資料表與索引。"""
        if not self._table_exists("groups"):
            self.execute(
                """
                CREATE TABLE groups (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    class_id INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
                )
                """
            )
        else:
            if not self._column_exists("groups", "description"):
                self.execute("ALTER TABLE groups ADD COLUMN description TEXT")
            if not self._column_exists("groups", "created_at"):
                self.execute(
                    """
                    ALTER TABLE groups
                    ADD COLUMN created_at TIMESTAMP
                    """
                )
                self.execute(
                    """
                    UPDATE groups
                    SET created_at = CURRENT_TIMESTAMP
                    WHERE created_at IS NULL
                    """
                )

        if not self._table_exists("group_members"):
            self.execute(
                """
                CREATE TABLE group_members (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    group_id INTEGER NOT NULL,
                    student_id INTEGER NOT NULL,
                    is_adjusted BOOLEAN DEFAULT FALSE,
                    joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
                    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
                    UNIQUE(group_id, student_id)
                )
                """
            )
        else:
            if not self._column_exists("group_members", "is_adjusted"):
                self.execute(
                    """
                    ALTER TABLE group_members
                    ADD COLUMN is_adjusted BOOLEAN DEFAULT FALSE
                    """
                )
            if not self._column_exists("group_members", "joined_at"):
                self.execute(
                    """
                    ALTER TABLE group_members
                    ADD COLUMN joined_at TIMESTAMP
                    """
                )
                self.execute(
                    """
                    UPDATE group_members
                    SET joined_at = CURRENT_TIMESTAMP
                    WHERE joined_at IS NULL
                    """
                )

        if not self._index_exists("idx_groups_class"):
            self.execute("CREATE INDEX idx_groups_class ON groups(class_id)")

        if not self._index_exists("idx_group_members_group"):
            self.execute("CREATE INDEX idx_group_members_group ON group_members(group_id)")

        if not self._index_exists("idx_group_members_student"):
            self.execute("CREATE INDEX idx_group_members_student ON group_members(student_id)")

    def _apply_migration_003_add_exam_max_scores(self) -> None:
        """補上班級層級的期中/期末滿分設定並從既有考試回填。"""
        if not self._column_exists("classes", "midterm_max_score"):
            self.execute(
                """
                ALTER TABLE classes
                ADD COLUMN midterm_max_score REAL NOT NULL DEFAULT 100
                CHECK(midterm_max_score > 0)
                """
            )

        if not self._column_exists("classes", "final_max_score"):
            self.execute(
                """
                ALTER TABLE classes
                ADD COLUMN final_max_score REAL NOT NULL DEFAULT 100
                CHECK(final_max_score > 0)
                """
            )

        self.execute(
            """
            UPDATE classes
            SET midterm_max_score = COALESCE(
                (
                    SELECT e.max_score
                    FROM exams e
                    WHERE e.class_id = classes.id AND e.exam_type = 'midterm'
                    ORDER BY e.created_at DESC, e.id DESC
                    LIMIT 1
                ),
                midterm_max_score
            )
            """
        )
        self.execute(
            """
            UPDATE classes
            SET final_max_score = COALESCE(
                (
                    SELECT e.max_score
                    FROM exams e
                    WHERE e.class_id = classes.id AND e.exam_type = 'final'
                    ORDER BY e.created_at DESC, e.id DESC
                    LIMIT 1
                ),
                final_max_score
            )
            """
        )

    def _apply_migration_004_add_semester_lock(self) -> None:
        """新增學期結算鎖定欄位。"""
        if not self._column_exists("classes", "is_locked"):
            self.execute(
                "ALTER TABLE classes ADD COLUMN is_locked BOOLEAN NOT NULL DEFAULT 0"
            )
        if not self._column_exists("classes", "locked_at"):
            self.execute("ALTER TABLE classes ADD COLUMN locked_at TIMESTAMP")
        if not self._column_exists("classes", "locked_by"):
            self.execute(
                "ALTER TABLE classes ADD COLUMN locked_by INTEGER REFERENCES users(id)"
            )

    def _apply_migration_005_add_email_log(self) -> None:
        """新增成績通知信寄送記錄表。"""
        if not self._table_exists("email_log"):
            self.execute(
                """
                CREATE TABLE email_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    class_id INTEGER NOT NULL,
                    student_id TEXT NOT NULL,
                    email TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('sent', 'failed')),
                    detail TEXT,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """
            )

        if not self._index_exists("idx_email_log_class_student"):
            self.execute(
                """
                CREATE INDEX idx_email_log_class_student
                    ON email_log(class_id, student_id)
                """
            )

    def _apply_migration_006_add_assignment_category(self) -> None:
        """assignments 加 category 欄位，區分作業 / 學習單（既有資料回填 'assignment'）。"""
        if not self._column_exists("assignments", "category"):
            self.execute(
                """
                ALTER TABLE assignments
                ADD COLUMN category TEXT NOT NULL DEFAULT 'assignment'
                CHECK(category IN ('assignment', 'worksheet'))
                """
            )

    def _apply_migration_007_expand_grade_weight_categories(self) -> None:
        """擴充 grade_weights 允許的成績類別（加入 worksheet、workshop）。

        SQLite 無法原地修改 CHECK，需重建資料表。grade_weights 沒有任何
        inbound 外鍵（沒有子表 cascade），故重建可安全置於一般交易內。
        """
        row = self.fetchone(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='grade_weights'"
        )
        if row and row["sql"] and "'worksheet'" in row["sql"]:
            return  # 已是新版六類別 CHECK

        self.execute(
            """
            CREATE TABLE grade_weights_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                class_id INTEGER NOT NULL,
                category TEXT NOT NULL CHECK(category IN ('interaction', 'worksheet', 'assignment', 'midterm', 'final', 'workshop')),
                weight REAL NOT NULL CHECK(weight >= 0 AND weight <= 100),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
                UNIQUE(class_id, category)
            )
            """
        )
        self.execute(
            """
            INSERT INTO grade_weights_new (id, class_id, category, weight, created_at, updated_at)
            SELECT id, class_id, category, weight, created_at, updated_at
            FROM grade_weights
            """
        )
        self.execute("DROP TABLE grade_weights")
        self.execute("ALTER TABLE grade_weights_new RENAME TO grade_weights")

    def _apply_migration_009_add_email_version(self) -> None:
        """email_log 加 version 欄位，讓成績通知信可分版本（V1/V2/...）重寄。

        （008 已被一次性重分類腳本用作 provenance 標記，故此處跳號到 009。）
        既有寄送記錄回填為版本 1。
        """
        if not self._column_exists("email_log", "version"):
            self.execute(
                "ALTER TABLE email_log ADD COLUMN version INTEGER NOT NULL DEFAULT 1"
            )

    def _apply_migration_010_add_assignment_lesson_date(self) -> None:
        """assignments 加 lesson_date 上課日期欄位（學習單請假 bypass 用）。"""
        if not self._column_exists("assignments", "lesson_date"):
            self.execute("ALTER TABLE assignments ADD COLUMN lesson_date DATE")

    def _apply_migration_011_add_attendance_leave_type(self) -> None:
        """擴充 attendance_records.record_type 允許 'leave'（請假）。

        SQLite 無法原地修改 CHECK，需重建資料表。attendance_records 沒有任何
        inbound 外鍵（沒有子表 cascade），故重建可安全置於一般交易內（同 007）。
        """
        row = self.fetchone(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='attendance_records'"
        )
        if row and row["sql"] and "'leave'" in row["sql"]:
            return  # 已是新版 CHECK（含 leave）

        self.execute(
            """
            CREATE TABLE attendance_records_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                class_id INTEGER NOT NULL,
                student_id INTEGER NOT NULL,
                date DATE NOT NULL,
                record_type TEXT NOT NULL CHECK(record_type IN ('absent', 'late', 'leave')),
                week_number INTEGER,
                note TEXT,
                recorded_by INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
                FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
                FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE RESTRICT,
                UNIQUE(class_id, student_id, date, record_type)
            )
            """
        )
        self.execute(
            """
            INSERT INTO attendance_records_new
                (id, class_id, student_id, date, record_type, week_number, note, recorded_by, created_at)
            SELECT id, class_id, student_id, date, record_type, week_number, note, recorded_by, created_at
            FROM attendance_records
            """
        )
        self.execute("DROP TABLE attendance_records")
        self.execute("ALTER TABLE attendance_records_new RENAME TO attendance_records")
        # 重建索引（DROP TABLE 會一併刪除其索引）
        self.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_attendance_student_date
                ON attendance_records(student_id, date)
            """
        )
        self.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_attendance_week
                ON attendance_records(class_id, week_number)
            """
        )

    def _apply_migration_012_add_student_notes(self) -> None:
        """students 加 notes 備註欄位（紙本學習單掃描後才顯示，不印在 PDF）。

        此欄位原先由 scripts/import_la_roster.py 直接 ALTER 加上去，未納入
        schema.sql 與 migration，導致全新初始化的 DB 缺少它、
        scripts/generate_la_worksheet.py 的 coalesce(s.notes,'') 會失敗。
        補一個冪等 handler，讓既有 DB 與新 DB 都具備此欄位。
        """
        if not self._column_exists("students", "notes"):
            self.execute("ALTER TABLE students ADD COLUMN notes TEXT")

    def _is_migration_applied(self, version: str) -> bool:
        """檢查 migration 是否已被記錄。"""
        row = self.fetchone(
            "SELECT 1 FROM schema_migrations WHERE version = ?",
            (version,)
        )
        return row is not None

    def _table_exists(self, table_name: str) -> bool:
        """檢查資料表是否存在。"""
        row = self.fetchone(
            """
            SELECT 1
            FROM sqlite_master
            WHERE type = 'table' AND name = ?
            """,
            (table_name,)
        )
        return row is not None

    def _index_exists(self, index_name: str) -> bool:
        """檢查索引是否存在。"""
        row = self.fetchone(
            """
            SELECT 1
            FROM sqlite_master
            WHERE type = 'index' AND name = ?
            """,
            (index_name,)
        )
        return row is not None

    _VALID_IDENTIFIER = frozenset(
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_"
    )

    def _column_exists(self, table_name: str, column_name: str) -> bool:
        """檢查欄位是否存在。"""
        # PRAGMA 不支援參數化查詢，因此驗證 table_name 只含合法識別字元
        if not all(c in self._VALID_IDENTIFIER for c in table_name):
            raise ValueError(f"Invalid table name: {table_name!r}")
        rows = self.fetchall(f"PRAGMA table_info({table_name})")
        return any(row["name"] == column_name for row in rows)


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
