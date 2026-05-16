"""
學生相關服務
"""
from datetime import datetime
from typing import Optional

from rapidfuzz import fuzz

from ..database.connection import DatabaseConnection, get_db
from ..database.models import Student, ClassStudent


class StudentService:
    """學生服務"""

    # update_student() 允許更新的欄位白名單，防止欄位名稱被誤用為動態輸入
    _ALLOWED_UPDATE_FIELDS: frozenset[str] = frozenset({"name", "department", "email", "updated_at"})

    def __init__(self, db: Optional[DatabaseConnection] = None):
        """
        初始化學生服務

        Args:
            db: 資料庫連線（可選，預設使用全域連線）
        """
        self.db = db or get_db()

    def create_student(
        self,
        student_id: str,
        name: str,
        department: str,
        email: Optional[str] = None
    ) -> Student:
        """
        建立學生

        Args:
            student_id: 學號（9位數字）
            name: 姓名
            department: 系所年級
            email: 電子郵件（可選）

        Returns:
            建立的學生物件
        """
        if len(student_id) != 9 or not student_id.isdigit():
            raise ValueError("學號必須為 9 位數字")

        sql = """
            INSERT INTO students (student_id, name, department, email)
            VALUES (?, ?, ?, ?)
        """
        cursor = self.db.execute(sql, (student_id, name, department, email))

        # 取得新建立的學生
        return self.get_student_by_id(cursor.lastrowid)

    def get_student_by_id(self, id: int) -> Optional[Student]:
        """
        依 ID 查詢學生

        Args:
            id: 學生 ID

        Returns:
            學生物件或 None
        """
        sql = "SELECT * FROM students WHERE id = ?"
        row = self.db.fetchone(sql, (id,))

        if row:
            return Student(
                id=row["id"],
                student_id=row["student_id"],
                name=row["name"],
                department=row["department"],
                email=row["email"],
                created_at=datetime.fromisoformat(row["created_at"]),
                updated_at=datetime.fromisoformat(row["updated_at"])
            )
        return None

    def get_student_by_student_id(self, student_id: str) -> Optional[Student]:
        """
        依學號查詢學生

        Args:
            student_id: 學號

        Returns:
            學生物件或 None
        """
        sql = "SELECT * FROM students WHERE student_id = ?"
        row = self.db.fetchone(sql, (student_id,))

        if row:
            return Student(
                id=row["id"],
                student_id=row["student_id"],
                name=row["name"],
                department=row["department"],
                email=row["email"],
                created_at=datetime.fromisoformat(row["created_at"]),
                updated_at=datetime.fromisoformat(row["updated_at"])
            )
        return None

    def search_students(self, keyword: str, fuzzy: bool = True) -> list[Student]:
        """
        搜尋學生（學號或姓名，支援模糊搜尋）

        Args:
            keyword: 搜尋關鍵字
            fuzzy: 是否啟用模糊搜尋（預設 True）

        Returns:
            學生列表
        """
        # 先使用精確匹配（LIKE 查詢）
        sql = """
            SELECT * FROM students
            WHERE student_id LIKE ? OR name LIKE ?
            ORDER BY student_id
        """
        rows = self.db.fetchall(sql, (f"%{keyword}%", f"%{keyword}%"))

        if rows:
            # 找到精確匹配，直接返回
            return [
                Student(
                    id=row["id"],
                    student_id=row["student_id"],
                    name=row["name"],
                    department=row["department"],
                    email=row["email"],
                    created_at=datetime.fromisoformat(row["created_at"]),
                    updated_at=datetime.fromisoformat(row["updated_at"])
                )
                for row in rows
            ]

        # 沒有精確匹配且啟用模糊搜尋，使用模糊匹配
        if fuzzy:
            all_students_sql = "SELECT * FROM students ORDER BY student_id"
            all_rows = self.db.fetchall(all_students_sql)

            if not all_rows:
                return []

            # 建立學生物件列表
            all_students = [
                Student(
                    id=row["id"],
                    student_id=row["student_id"],
                    name=row["name"],
                    department=row["department"],
                    email=row["email"],
                    created_at=datetime.fromisoformat(row["created_at"]),
                    updated_at=datetime.fromisoformat(row["updated_at"])
                )
                for row in all_rows
            ]

            matches = []
            for student in all_students:
                score = fuzz.ratio(keyword, student.name)
                if score >= 60:
                    matches.append((score, student.student_id, student.id, student))

            matches.sort(key=lambda item: (-item[0], item[1], item[2]))
            return [student for _, _, _, student in matches[:5]]

        return []

    def get_class_students(self, class_id: int) -> list[Student]:
        """
        取得班級的所有學生

        Args:
            class_id: 班級 ID

        Returns:
            學生列表
        """
        sql = """
            SELECT s.* FROM students s
            INNER JOIN class_students cs ON s.id = cs.student_id
            WHERE cs.class_id = ?
            ORDER BY s.department, s.student_id
        """
        rows = self.db.fetchall(sql, (class_id,))

        return [
            Student(
                id=row["id"],
                student_id=row["student_id"],
                name=row["name"],
                department=row["department"],
                email=row["email"],
                created_at=datetime.fromisoformat(row["created_at"]),
                updated_at=datetime.fromisoformat(row["updated_at"])
            )
            for row in rows
        ]

    def add_student_to_class(self, class_id: int, student_id: int) -> ClassStudent:
        """
        將學生加入班級

        Args:
            class_id: 班級 ID
            student_id: 學生 ID

        Returns:
            班級-學生關聯物件
        """
        sql = """
            INSERT INTO class_students (class_id, student_id)
            VALUES (?, ?)
        """
        cursor = self.db.execute(sql, (class_id, student_id))

        # 取得新建立的關聯
        row = self.db.fetchone(
            "SELECT * FROM class_students WHERE id = ?",
            (cursor.lastrowid,)
        )

        return ClassStudent(
            id=row["id"],
            class_id=row["class_id"],
            student_id=row["student_id"],
            enrolled_at=datetime.fromisoformat(row["enrolled_at"])
        )

    def update_student(
        self,
        student_id: int,
        name: Optional[str] = None,
        department: Optional[str] = None,
        email: Optional[str] = None
    ) -> Optional[Student]:
        """
        更新學生資料

        Args:
            student_id: 學生 ID
            name: 新姓名（可選）
            department: 新系所（可選）
            email: 新郵件（可選）

        Returns:
            更新後的學生物件或 None
        """
        # 先取得現有資料
        student = self.get_student_by_id(student_id)
        if not student:
            return None

        # 建立更新欄位
        updates = []
        params = []

        if name is not None:
            updates.append("name = ?")
            params.append(name)

        if department is not None:
            updates.append("department = ?")
            params.append(department)

        if email is not None:
            updates.append("email = ?")
            params.append(email)

        if not updates:
            return student

        # 加入更新時間
        updates.append("updated_at = CURRENT_TIMESTAMP")
        params.append(student_id)

        # 只允許白名單欄位進入 SQL（防止欄位名稱誤用）
        for clause in updates:
            field = clause.split("=")[0].strip()
            assert field in self._ALLOWED_UPDATE_FIELDS, f"Unexpected field: {field}"

        sql = f"UPDATE students SET {', '.join(updates)} WHERE id = ?"
        self.db.execute(sql, tuple(params))

        # 回傳更新後的資料
        return self.get_student_by_id(student_id)
