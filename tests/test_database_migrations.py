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

        CREATE TABLE exams (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            exam_type TEXT NOT NULL,
            max_score REAL NOT NULL DEFAULT 100,
            exam_date DATE,
            description TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        INSERT INTO users (username, display_name, role)
        VALUES ('teacher', '教師', 'teacher');

        INSERT INTO classes (name, year, semester, description, created_by)
        VALUES ('舊版班級', 2026, 2, 'legacy', 1);

        INSERT INTO exams (class_id, name, exam_type, max_score, created_at)
        VALUES (1, '舊版期中考', 'midterm', 120, '2026-03-10 10:00:00');

        INSERT INTO exams (class_id, name, exam_type, max_score, created_at)
        VALUES (1, '舊版期末考', 'final', 95, '2026-04-10 10:00:00');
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
    assert "midterm_max_score" in class_columns
    assert "final_max_score" in class_columns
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
        "003_add_exam_max_scores",
        "004_add_semester_lock",
        "005_add_email_log",
        "006_add_assignment_category",
        "007_expand_grade_weight_categories",
        "009_add_email_version",
        "010_add_assignment_lesson_date",
        "011_add_attendance_leave_type",
        "012_add_student_notes",
    }
    # 006：作業 category 欄位（既有資料回填 'assignment'）
    assignment_columns = {
        row["name"] for row in db.fetchall("PRAGMA table_info(assignments)")
    }
    assert "category" in assignment_columns
    # 010：assignments 加 lesson_date 欄位
    assert "lesson_date" in assignment_columns
    # 012：students 加 notes 備註欄位（消除 schema drift）
    student_columns = {
        row["name"] for row in db.fetchall("PRAGMA table_info(students)")
    }
    assert "notes" in student_columns
    # 011：attendance_records.record_type CHECK 接受 'leave'
    attendance_sql = db.fetchone(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='attendance_records'"
    )["sql"]
    assert "'leave'" in attendance_sql
    # 007：grade_weights 接受新類別 worksheet / workshop
    grade_weights_sql = db.fetchone(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='grade_weights'"
    )["sql"]
    assert "worksheet" in grade_weights_sql and "workshop" in grade_weights_sql
    # 009：email_log 版本欄位
    email_log_columns = {
        row["name"] for row in db.fetchall("PRAGMA table_info(email_log)")
    }
    assert "version" in email_log_columns
    # 004：學期鎖定欄位
    assert "is_locked" in class_columns
    assert "locked_at" in class_columns
    assert "locked_by" in class_columns
    # 005：寄送記錄表
    assert db.fetchone(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'email_log'"
    ) is not None
    assert db.fetchone(
        "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_email_log_class_student'"
    ) is not None

    row = db.fetchone(
        """
        SELECT
            semester_start_date,
            total_weeks,
            midterm_max_score,
            final_max_score
        FROM classes
        WHERE id = 1
        """
    )
    assert row["semester_start_date"] is None
    assert row["total_weeks"] == 16
    assert float(row["midterm_max_score"]) == 120.0
    assert float(row["final_max_score"]) == 95.0

    db.close()
