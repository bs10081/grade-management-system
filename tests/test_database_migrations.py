"""測試 legacy schema 升級流程。"""
import sqlite3

from grade_tui.database.connection import DatabaseConnection


def test_initialize_schema_migrates_legacy_database(tmp_path):
    """舊版資料庫應該被升級到目前 schema。"""
    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(db_path)
    conn.executescript(
        """
        CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            role TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE classes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            year INTEGER NOT NULL,
            semester INTEGER NOT NULL,
            description TEXT,
            created_by INTEGER NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            department TEXT NOT NULL,
            email TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE class_students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            enrolled_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(class_id, student_id)
        );

        CREATE TABLE daily_interactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            date DATE NOT NULL,
            score REAL NOT NULL DEFAULT 0,
            note TEXT,
            recorded_by INTEGER NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        INSERT INTO users (username, display_name, role)
        VALUES ('teacher', '教師', 'teacher');

        INSERT INTO classes (name, year, semester, description, created_by)
        VALUES ('舊版班級', 2026, 2, 'legacy', 1);
        """
    )
    conn.commit()
    conn.close()

    db = DatabaseConnection(db_path)
    db.initialize_schema()

    class_columns = {
        row["name"] for row in db.fetchall("PRAGMA table_info(classes)")
    }
    interaction_columns = {
        row["name"] for row in db.fetchall("PRAGMA table_info(daily_interactions)")
    }
    migration_versions = {
        row["version"] for row in db.fetchall("SELECT version FROM schema_migrations")
    }

    assert "semester_start_date" in class_columns
    assert "total_weeks" in class_columns
    assert "week_number" in interaction_columns
    assert db.fetchone(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'groups'"
    ) is not None
    assert db.fetchone(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'group_members'"
    ) is not None
    assert migration_versions == {
        "001_add_semester_config",
        "002_add_groups",
    }

    row = db.fetchone("SELECT semester_start_date, total_weeks FROM classes WHERE id = 1")
    assert row["semester_start_date"] is None
    assert row["total_weeks"] == 16

    db.close()
