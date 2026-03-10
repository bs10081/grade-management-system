"""
測試出缺席功能
"""
import pytest
from datetime import date, datetime
from src.grade_tui.database.connection import DatabaseConnection
from src.grade_tui.services.grade import GradeService
from src.grade_tui.services.class_service import ClassService
from src.grade_tui.services.student import StudentService
from src.grade_tui.database.models import AttendanceRecord


@pytest.fixture
def db():
    """建立測試資料庫連線"""
    db = DatabaseConnection(":memory:")
    db.initialize_schema()
    yield db
    db.close()


@pytest.fixture
def grade_service(db):
    """建立 GradeService"""
    return GradeService(db)


@pytest.fixture
def class_service(db):
    """建立 ClassService"""
    return ClassService(db)


@pytest.fixture
def student_service(db):
    """建立 StudentService"""
    return StudentService(db)


@pytest.fixture
def test_user(db):
    """建立測試使用者"""
    sql = """
        INSERT INTO users (username, display_name, role)
        VALUES (?, ?, ?)
    """
    cursor = db.execute(sql, ("test_user", "測試使用者", "teacher"))
    return cursor.lastrowid


@pytest.fixture
def test_class(db, test_user):
    """建立測試班級"""
    sql = """
        INSERT INTO classes (name, year, semester, description, created_by, semester_start_date, total_weeks)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """
    cursor = db.execute(
        sql,
        ("測試班級", 113, 1, "測試用班級", test_user, "2024-09-01", 16)
    )
    return cursor.lastrowid


@pytest.fixture
def test_students(db, student_service):
    """建立測試學生"""
    students = []
    for i in range(3):
        student = student_service.create_student(
            student_id=f"11321300{i+1}",
            name=f"測試學生{i+1}",
            department="資管系2"
        )
        students.append(student)
    return students


@pytest.fixture
def enroll_students(db, test_class, test_students):
    """將學生加入班級"""
    sql = """
        INSERT INTO class_students (class_id, student_id)
        VALUES (?, ?)
    """
    for student in test_students:
        db.execute(sql, (test_class, student.id))


class TestAttendanceRecord:
    """測試出缺席記錄功能"""

    def test_add_absent_record(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試新增缺席記錄"""
        student = test_students[0]
        record_date = date(2024, 9, 10)  # 第 2 週

        # 新增缺席記錄
        record = grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=record_date,
            record_type="absent",
            recorded_by=test_user,
            note="未到課"
        )

        # 驗證
        assert record is not None
        assert record.class_id == test_class
        assert record.student_id == student.id
        assert record.date == record_date
        assert record.record_type == "absent"
        assert record.week_number == 2
        assert record.note == "未到課"
        assert record.recorded_by == test_user

    def test_add_late_record(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試新增遲到記錄"""
        student = test_students[0]
        record_date = date(2024, 9, 15)  # 第 3 週

        # 新增遲到記錄
        record = grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=record_date,
            record_type="late",
            recorded_by=test_user,
            note="遲到 10 分鐘"
        )

        # 驗證
        assert record is not None
        assert record.record_type == "late"
        assert record.week_number == 3
        assert record.note == "遲到 10 分鐘"

    def test_duplicate_attendance_record(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試重複記錄應該更新"""
        student = test_students[0]
        record_date = date(2024, 9, 10)

        # 第一次新增
        record1 = grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=record_date,
            record_type="absent",
            recorded_by=test_user,
            note="未到課"
        )

        # 第二次新增（同日期、同類型）- 應該更新
        record2 = grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=record_date,
            record_type="absent",
            recorded_by=test_user,
            note="已請假"
        )

        # 驗證：應該是更新同一筆記錄
        assert record2.id == record1.id
        assert record2.note == "已請假"

    def test_get_attendance_by_week(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試取得指定週次的出缺席記錄"""
        # 新增多筆記錄
        for i, student in enumerate(test_students):
            grade_service.add_attendance_record(
                class_id=test_class,
                student_id=student.id,
                date=date(2024, 9, 10),  # 第 2 週
                record_type="absent" if i % 2 == 0 else "late",
                recorded_by=test_user
            )

        # 取得第 2 週的記錄
        records = grade_service.get_attendance_by_week(test_class, 2)

        # 驗證
        assert len(records) == 3
        for student, record in records:
            assert student.id in [s.id for s in test_students]
            assert record.week_number == 2
            assert record.record_type in ["absent", "late"]

    def test_get_student_attendance_summary(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試取得學生的出缺席統計"""
        student = test_students[0]

        # 新增多筆記錄
        grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=date(2024, 9, 10),
            record_type="absent",
            recorded_by=test_user
        )
        grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=date(2024, 9, 17),
            record_type="late",
            recorded_by=test_user
        )
        grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=date(2024, 9, 24),
            record_type="absent",
            recorded_by=test_user
        )

        # 取得統計
        summary = grade_service.get_student_attendance(test_class, student.id)

        # 驗證
        assert summary is not None
        assert summary["absent_count"] == 2
        assert summary["late_count"] == 1
        assert summary["total_count"] == 3

    def test_delete_attendance_record(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試刪除出缺席記錄"""
        student = test_students[0]

        # 新增記錄
        record = grade_service.add_attendance_record(
            class_id=test_class,
            student_id=student.id,
            date=date(2024, 9, 10),
            record_type="absent",
            recorded_by=test_user
        )

        # 刪除記錄
        success = grade_service.delete_attendance_record(record.id)
        assert success is True

        # 驗證已刪除
        records = grade_service.get_attendance_by_week(test_class, 2)
        assert len(records) == 0

    def test_invalid_record_type(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試無效的記錄類型"""
        student = test_students[0]

        with pytest.raises(Exception):
            grade_service.add_attendance_record(
                class_id=test_class,
                student_id=student.id,
                date=date(2024, 9, 10),
                record_type="invalid_type",  # 無效類型
                recorded_by=test_user
            )

    def test_attendance_with_no_semester_start(self, grade_service, test_students, test_user, student_service, db):
        """測試沒有設定學期開始日期時的出缺席記錄"""
        # 建立一個沒有學期開始日期的班級
        sql = """
            INSERT INTO classes (name, year, semester, created_by, semester_start_date)
            VALUES (?, ?, ?, ?, ?)
        """
        cursor = db.execute(sql, ("無開始日期班級", 113, 1, test_user, None))
        test_class_id = cursor.lastrowid

        # 將學生加入班級
        sql = """
            INSERT INTO class_students (class_id, student_id)
            VALUES (?, ?)
        """
        db.execute(sql, (test_class_id, test_students[0].id))

        student = test_students[0]

        # 新增記錄
        record = grade_service.add_attendance_record(
            class_id=test_class_id,
            student_id=student.id,
            date=date(2024, 9, 10),
            record_type="absent",
            recorded_by=test_user
        )

        # 驗證：week_number 應該是 None
        assert record is not None
        assert record.week_number is None

    def test_add_attendance_future_date(self, grade_service, test_class, test_students, test_user, enroll_students):
        """測試不能記錄未來日期的出缺席"""
        from datetime import timedelta
        student = test_students[0]
        future_date = date.today() + timedelta(days=7)

        # 嘗試記錄未來日期，應該拋出 ValueError
        with pytest.raises(ValueError, match="Cannot record attendance for future dates"):
            grade_service.add_attendance_record(
                class_id=test_class,
                student_id=student.id,
                date=future_date,
                record_type="absent",
                recorded_by=test_user
            )

    def test_add_attendance_invalid_class(self, grade_service, test_students, test_user):
        """測試不存在的班級 ID"""
        student = test_students[0]
        invalid_class_id = 999

        # 嘗試使用不存在的班級 ID，應該拋出 ValueError
        with pytest.raises(ValueError, match="Class .* does not exist"):
            grade_service.add_attendance_record(
                class_id=invalid_class_id,
                student_id=student.id,
                date=date.today(),
                record_type="absent",
                recorded_by=test_user
            )

    def test_add_attendance_student_not_in_class(self, grade_service, test_class, test_students, test_user, enroll_students, student_service):
        """測試學生不在班級中"""
        # 建立一個新學生但不加入班級
        new_student = student_service.create_student(
            student_id="113213099",
            name="不在班級的學生",
            department="資管系2"
        )

        # 嘗試記錄不在班級中的學生，應該拋出 ValueError
        with pytest.raises(ValueError, match="Student .* is not enrolled in class"):
            grade_service.add_attendance_record(
                class_id=test_class,
                student_id=new_student.id,
                date=date.today(),
                record_type="absent",
                recorded_by=test_user
            )
