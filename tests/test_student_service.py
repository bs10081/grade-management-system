"""
測試學生服務
"""
import pytest
from datetime import datetime
from pathlib import Path

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.student import StudentService


@pytest.fixture
def db():
    """測試用資料庫"""
    db_path = Path("test_grades.db")
    if db_path.exists():
        db_path.unlink()

    db = DatabaseConnection(db_path)
    db.initialize_schema()

    yield db

    db.close()
    if db_path.exists():
        db_path.unlink()


@pytest.fixture
def student_service(db):
    """學生服務實例"""
    return StudentService(db)


def test_create_student(student_service):
    """測試建立學生"""
    student = student_service.create_student(
        student_id="113213001",
        name="測試學生",
        department="資管系2"
    )

    assert student.student_id == "113213001"
    assert student.name == "測試學生"
    assert student.department == "資管系2"
    assert isinstance(student.created_at, datetime)


def test_get_student_by_student_id(student_service):
    """測試依學號查詢學生"""
    # 建立學生
    student_service.create_student(
        student_id="113213001",
        name="測試學生",
        department="資管系2"
    )

    # 查詢
    student = student_service.get_student_by_student_id("113213001")

    assert student is not None
    assert student.student_id == "113213001"
    assert student.name == "測試學生"


def test_search_students_partial_id(student_service):
    """測試部分學號搜尋"""
    # 建立多位學生
    student_service.create_student("113213001", "學生1", "資管系2")
    student_service.create_student("113213002", "學生2", "資管系2")
    student_service.create_student("113328001", "學生3", "應光系2")

    # 搜尋 "213"
    results = student_service.search_students("213")

    assert len(results) == 2
    assert all("213" in s.student_id for s in results)


def test_search_students_by_name(student_service):
    """測試姓名搜尋"""
    student_service.create_student("113213001", "張三", "資管系2")
    student_service.create_student("113213002", "李四", "資管系2")

    # 搜尋姓名
    results = student_service.search_students("張")

    assert len(results) == 1
    assert results[0].name == "張三"


def test_add_student_to_class(student_service, db):
    """測試將學生加入班級"""
    # 建立使用者（如果不存在）
    db.execute(
        "INSERT OR IGNORE INTO users (username, display_name, role) VALUES (?, ?, ?)",
        ("teacher", "教師", "teacher")
    )
    user_id = db.fetchone("SELECT id FROM users WHERE username = 'teacher'")["id"]

    # 建立班級
    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
        ("測試班級", 2026, 2, user_id)
    )
    class_id = db.fetchone("SELECT id FROM classes ORDER BY id DESC LIMIT 1")["id"]

    # 建立學生
    student = student_service.create_student("113213001", "測試學生", "資管系2")

    # 加入班級
    class_student = student_service.add_student_to_class(class_id, student.id)

    assert class_student.class_id == class_id
    assert class_student.student_id == student.id

    # 查詢班級學生
    students = student_service.get_class_students(class_id)
    assert len(students) == 1
    assert students[0].student_id == "113213001"
