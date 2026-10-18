"""
成績相關服務
"""
from datetime import date, datetime, timedelta
from typing import Optional

from ..database.connection import DatabaseConnection, get_db
from ..database.models import (
    DailyInteraction,
    Assignment,
    AssignmentScore,
    Exam,
    ExamScore,
    GradeWeight,
    StudentGradeSummary,
    StudentExamResult,
    Student,
    AttendanceRecord
)


class SemesterLockedError(Exception):
    """學期已結算鎖定，不允許寫入成績。"""


class GradeService:
    """成績服務"""

    def __init__(self, db: Optional[DatabaseConnection] = None):
        """
        初始化成績服務

        Args:
            db: 資料庫連線（可選，預設使用全域連線）
        """
        self.db = db or get_db()

    def _ensure_semester_unlocked(self, class_id: int) -> None:
        """若班級已鎖定學期，拋出 SemesterLockedError。"""
        row = self.db.fetchone(
            "SELECT is_locked FROM classes WHERE id = ?", (class_id,)
        )
        if row and row["is_locked"]:
            raise SemesterLockedError(
                f"班級 {class_id} 的學期已結算鎖定，無法再寫入成績。"
                "如需解鎖請至「9. 學期設定 → 解除結算」。"
            )

    # ========== 課堂互動 ==========

    def get_current_week(
        self,
        class_id: int,
        target_date: Optional[date] = None
    ) -> Optional[int]:
        """
        計算目前是第幾週

        Args:
            class_id: 班級 ID
            target_date: 目標日期（預設今天）

        Returns:
            週次（1-based）或 None（如果學期尚未開始或已結束）
        """
        if target_date is None:
            target_date = date.today()

        # 取得班級的學期設定
        sql = """
            SELECT semester_start_date, total_weeks
            FROM classes
            WHERE id = ?
        """
        row = self.db.fetchone(sql, (class_id,))

        if not row or not row["semester_start_date"]:
            return None

        start_date = date.fromisoformat(row["semester_start_date"])
        total_weeks = row["total_weeks"] or 16

        # 計算週次
        days_diff = (target_date - start_date).days

        # 學期尚未開始
        if days_diff < 0:
            return None

        week_number = (days_diff // 7) + 1

        # 學期已結束
        if week_number > total_weeks:
            return None

        return week_number

    def get_date_for_week(self, class_id: int, week_number: int) -> Optional[date]:
        """
        根據週次計算對應的日期（該週的第一天）

        Args:
            class_id: 班級 ID
            week_number: 週次（1-based）

        Returns:
            該週第一天的日期，或 None
        """
        sql = """
            SELECT semester_start_date, total_weeks
            FROM classes
            WHERE id = ?
        """
        row = self.db.fetchone(sql, (class_id,))

        if not row or not row["semester_start_date"]:
            return None

        start_date = date.fromisoformat(row["semester_start_date"])
        total_weeks = row["total_weeks"] or 16

        if week_number < 1 or week_number > total_weeks:
            return None

        return start_date + timedelta(days=(week_number - 1) * 7)

    def add_daily_interaction(
        self,
        class_id: int,
        student_id: int,
        score: float,
        recorded_by: int,
        interaction_date: Optional[date] = None,
        note: Optional[str] = None
    ) -> DailyInteraction:
        """
        新增課堂互動記錄

        Args:
            class_id: 班級 ID
            student_id: 學生 ID
            score: 分數
            recorded_by: 記錄者 ID
            interaction_date: 日期（預設今天）
            note: 備註

        Returns:
            課堂互動記錄物件
        """
        if interaction_date is None:
            interaction_date = date.today()

        if interaction_date > date.today():
            raise ValueError(
                f"Cannot record interaction for future dates. "
                f"Date: {interaction_date}, Today: {date.today()}"
            )

        self._ensure_semester_unlocked(class_id)
        self._ensure_class_exists(class_id)
        self._ensure_student_enrolled(class_id, student_id)

        # 自動計算週次
        week_number = self.get_current_week(class_id, interaction_date)

        sql = """
            INSERT INTO daily_interactions
            (class_id, student_id, date, score, note, week_number, recorded_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """
        cursor = self.db.execute(
            sql,
            (class_id, student_id, interaction_date.isoformat(), score, note, week_number, recorded_by)
        )

        # 取得新建立的記錄
        row = self.db.fetchone(
            "SELECT * FROM daily_interactions WHERE id = ?",
            (cursor.lastrowid,)
        )

        return self._row_to_daily_interaction(row)

    def delete_daily_interaction(self, record_id: int) -> bool:
        """
        刪除課堂互動記錄

        Args:
            record_id: 記錄 ID

        Returns:
            是否成功刪除

        Raises:
            SemesterLockedError: 記錄所屬班級的學期已結算鎖定
        """
        row = self.db.fetchone(
            "SELECT class_id FROM daily_interactions WHERE id = ?",
            (record_id,)
        )
        if not row:
            return False

        self._ensure_semester_unlocked(row["class_id"])

        cursor = self.db.execute(
            "DELETE FROM daily_interactions WHERE id = ?",
            (record_id,)
        )
        return cursor.rowcount > 0

    def get_student_interaction_score(
        self,
        class_id: int,
        student_id: int
    ) -> float:
        """
        取得學生的課堂互動總分

        Args:
            class_id: 班級 ID
            student_id: 學生 ID

        Returns:
            總分
        """
        sql = """
            SELECT COALESCE(SUM(score), 0) as total
            FROM daily_interactions
            WHERE class_id = ? AND student_id = ?
        """
        row = self.db.fetchone(sql, (class_id, student_id))
        return float(row["total"]) if row else 0.0

    def get_interaction_dates(self, class_id: int) -> list[date]:
        """
        取得班級所有有課堂互動記錄的日期列表（按日期排序）

        Args:
            class_id: 班級 ID

        Returns:
            日期列表
        """
        sql = """
            SELECT DISTINCT date
            FROM daily_interactions
            WHERE class_id = ?
            ORDER BY date
        """
        rows = self.db.fetchall(sql, (class_id,))
        return [date.fromisoformat(row["date"]) for row in rows]

    def get_student_daily_interactions(
        self,
        class_id: int,
        student_id: int
    ) -> dict[date, float]:
        """
        取得學生在每個日期的課堂互動當日總分

        Args:
            class_id: 班級 ID
            student_id: 學生 ID

        Returns:
            日期 -> 當日總分的字典
        """
        sql = """
            SELECT date, SUM(score) as daily_total
            FROM daily_interactions
            WHERE class_id = ? AND student_id = ?
            GROUP BY date
            ORDER BY date
        """
        rows = self.db.fetchall(sql, (class_id, student_id))
        return {
            date.fromisoformat(row["date"]): float(row["daily_total"])
            for row in rows
        }

    def get_interactions_by_week(
        self,
        class_id: int,
        week_number: int
    ) -> list[tuple[Student, DailyInteraction]]:
        """
        取得指定週次的所有加分記錄

        Args:
            class_id: 班級 ID
            week_number: 週次

        Returns:
            學生和互動記錄的 tuple 列表
        """
        sql = """
            SELECT
                s.id as student_id,
                s.student_id as student_number,
                s.name as student_name,
                s.department,
                s.email,
                s.created_at as student_created_at,
                s.updated_at as student_updated_at,
                di.id as interaction_id,
                di.class_id,
                di.student_id as interaction_student_id,
                di.date,
                di.score,
                di.note,
                di.week_number,
                di.recorded_by,
                di.created_at as interaction_created_at
            FROM daily_interactions di
            INNER JOIN students s ON di.student_id = s.id
            WHERE di.class_id = ? AND di.week_number = ?
            ORDER BY di.created_at DESC
        """
        rows = self.db.fetchall(sql, (class_id, week_number))

        results = []
        for row in rows:
            student = Student(
                id=row["student_id"],
                student_id=row["student_number"],
                name=row["student_name"],
                department=row["department"],
                email=row["email"],
                created_at=datetime.fromisoformat(row["student_created_at"]),
                updated_at=datetime.fromisoformat(row["student_updated_at"])
            )
            interaction = DailyInteraction(
                id=row["interaction_id"],
                class_id=row["class_id"],
                student_id=row["interaction_student_id"],
                date=date.fromisoformat(row["date"]),
                score=float(row["score"]),
                note=row["note"],
                week_number=row["week_number"],
                recorded_by=row["recorded_by"],
                created_at=datetime.fromisoformat(row["interaction_created_at"])
            )
            results.append((student, interaction))

        return results

    def get_week_summary(self, class_id: int) -> dict[int, int]:
        """
        取得每週加分記錄數量摘要

        Args:
            class_id: 班級 ID

        Returns:
            週次 -> 記錄數量的字典
        """
        sql = """
            SELECT week_number, COUNT(*) as count
            FROM daily_interactions
            WHERE class_id = ? AND week_number IS NOT NULL
            GROUP BY week_number
            ORDER BY week_number
        """
        rows = self.db.fetchall(sql, (class_id,))
        return {row["week_number"]: row["count"] for row in rows}

    # ========== 作業 ==========

    def create_assignment(
        self,
        class_id: int,
        name: str,
        max_score: float = 100.0,
        weight: float = 1.0,
        due_date: Optional[date] = None,
        description: Optional[str] = None,
        category: str = "assignment",
        lesson_date: Optional[date] = None
    ) -> Assignment:
        """
        建立作業 / 學習單

        Args:
            class_id: 班級 ID
            name: 名稱
            max_score: 滿分
            weight: 權重
            due_date: 截止日期
            description: 說明
            category: 類別（'assignment' 作業 / 'worksheet' 學習單）
            lesson_date: 上課日期（學習單用：學生於此日請假則 bypass 該份）

        Returns:
            作業物件

        Raises:
            SemesterLockedError: 班級學期已結算鎖定
        """
        self._ensure_semester_unlocked(class_id)
        self._ensure_class_exists(class_id)
        max_score = self._validate_max_score(max_score)
        weight = float(weight)
        if weight <= 0:
            raise ValueError("weight must be greater than 0")
        if category not in ("assignment", "worksheet"):
            raise ValueError(f"Invalid category: {category}")

        sql = """
            INSERT INTO assignments
            (class_id, name, max_score, weight, due_date, description, category, lesson_date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """
        due_date_str = due_date.isoformat() if due_date else None
        lesson_date_str = lesson_date.isoformat() if lesson_date else None
        cursor = self.db.execute(
            sql,
            (class_id, name, max_score, weight, due_date_str, description,
             category, lesson_date_str)
        )

        row = self.db.fetchone(
            "SELECT * FROM assignments WHERE id = ?",
            (cursor.lastrowid,)
        )

        return self._row_to_assignment(row)

    def record_assignment_score(
        self,
        assignment_id: int,
        student_id: int,
        score: float,
        recorded_by: int,
        note: Optional[str] = None
    ) -> AssignmentScore:
        """
        記錄作業分數

        Args:
            assignment_id: 作業 ID
            student_id: 學生 ID
            score: 分數
            recorded_by: 記錄者 ID
            note: 備註

        Returns:
            作業成績物件
        """
        assignment = self.db.fetchone(
            "SELECT class_id, max_score FROM assignments WHERE id = ?",
            (assignment_id,)
        )
        if not assignment:
            raise ValueError(f"Assignment {assignment_id} does not exist")

        self._ensure_semester_unlocked(assignment["class_id"])
        self._ensure_student_enrolled(assignment["class_id"], student_id)
        score = float(score)
        max_score = float(assignment["max_score"])
        if score < 0 or score > max_score:
            raise ValueError(f"Score must be between 0 and {max_score}")

        sql = """
            INSERT INTO assignment_scores
            (assignment_id, student_id, score, note, recorded_by)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(assignment_id, student_id) DO UPDATE SET
                score = excluded.score,
                note = excluded.note,
                recorded_by = excluded.recorded_by,
                updated_at = CURRENT_TIMESTAMP
        """
        self.db.execute(sql, (assignment_id, student_id, score, note, recorded_by))

        # 取得記錄
        row = self.db.fetchone(
            """
            SELECT * FROM assignment_scores
            WHERE assignment_id = ? AND student_id = ?
            """,
            (assignment_id, student_id)
        )

        return self._row_to_assignment_score(row)

    def get_student_assignment_average(
        self,
        class_id: int,
        student_id: int,
        category: str = "assignment"
    ) -> Optional[float]:
        """
        取得學生指定類別的作業平均分數（百分制、加權）

        每份作業先以滿分換算成百分制再加權平均，
        未繳交的作業依「缺交算 0」政策計 0 分。

        請假 bypass：若學生在某項的 lesson_date 當天有 'leave'（請假）記錄，
        該項整份排除（不進分子也不進分母），等同「應算份數」少一份。

        Args:
            class_id: 班級 ID
            student_id: 學生 ID
            category: 作業類別（'assignment' 作業 / 'worksheet' 學習單）

        Returns:
            百分制平均分數；班上該類別沒有任何項目（或全部被請假 bypass）時回傳 None
        """
        sql = """
            SELECT
                SUM(COALESCE(asg.score / a.max_score * 100.0, 0) * a.weight)
                    / NULLIF(SUM(a.weight), 0) as average
            FROM assignments a
            LEFT JOIN assignment_scores asg
                ON a.id = asg.assignment_id AND asg.student_id = ?
            WHERE a.class_id = ? AND a.category = ?
              AND NOT EXISTS (
                  SELECT 1 FROM attendance_records ar
                  WHERE ar.class_id = a.class_id
                    AND ar.student_id = ?
                    AND ar.record_type = 'leave'
                    AND a.lesson_date IS NOT NULL
                    AND ar.date = a.lesson_date
              )
        """
        row = self.db.fetchone(sql, (student_id, class_id, category, student_id))
        return float(row["average"]) if row and row["average"] is not None else None

    def get_leave_bypassed_assignment_ids(
        self,
        class_id: int,
        student_id: int
    ) -> set[int]:
        """取得因學生請假而被 bypass 的項目 id 集合。

        即 lesson_date 已設定、且學生於該日有 'leave'（請假）記錄的項目。
        供報表標示與「應算份數」一致性使用。
        """
        sql = """
            SELECT a.id
            FROM assignments a
            WHERE a.class_id = ?
              AND a.lesson_date IS NOT NULL
              AND EXISTS (
                  SELECT 1 FROM attendance_records ar
                  WHERE ar.class_id = a.class_id
                    AND ar.student_id = ?
                    AND ar.record_type = 'leave'
                    AND ar.date = a.lesson_date
              )
        """
        rows = self.db.fetchall(sql, (class_id, student_id))
        return {row["id"] for row in rows}

    def get_class_assignments(self, class_id: int) -> list[Assignment]:
        """
        取得班級所有作業列表（按建立時間排序）

        Args:
            class_id: 班級 ID

        Returns:
            作業列表
        """
        sql = """
            SELECT * FROM assignments
            WHERE class_id = ?
            ORDER BY created_at
        """
        rows = self.db.fetchall(sql, (class_id,))
        return [self._row_to_assignment(row) for row in rows]

    def get_student_assignment_scores(
        self,
        class_id: int,
        student_id: int
    ) -> dict[str, Optional[float]]:
        """
        取得學生所有作業成績（作業名稱 -> 分數）

        Args:
            class_id: 班級 ID
            student_id: 學生 ID

        Returns:
            作業名稱 -> 分數的字典（未作答的作業不包含在字典中）
        """
        sql = """
            SELECT a.name, asg.score
            FROM assignments a
            LEFT JOIN assignment_scores asg
                ON a.id = asg.assignment_id AND asg.student_id = ?
            WHERE a.class_id = ?
            ORDER BY a.created_at
        """
        rows = self.db.fetchall(sql, (student_id, class_id))
        return {
            row["name"]: float(row["score"]) if row["score"] is not None else None
            for row in rows
        }

    # ========== 考試 ==========

    def create_exam(
        self,
        class_id: int,
        name: str,
        exam_type: str,
        max_score: Optional[float] = None,
        exam_date: Optional[date] = None,
        description: Optional[str] = None
    ) -> Exam:
        """
        建立考試

        Args:
            class_id: 班級 ID
            name: 考試名稱
            exam_type: 考試類型（'midterm' or 'final'）
            max_score: 滿分
            exam_date: 考試日期
            description: 說明

        Returns:
            考試物件

        Raises:
            SemesterLockedError: 班級學期已結算鎖定
        """
        self._ensure_semester_unlocked(class_id)
        self._ensure_class_exists(class_id)
        exam_type = self._validate_exam_type(exam_type)
        resolved_max_score = (
            self.get_default_exam_max_score(class_id, exam_type)
            if max_score is None
            else self._validate_max_score(max_score)
        )

        existing_exam = self.db.fetchone(
            """
            SELECT id
            FROM exams
            WHERE class_id = ? AND exam_type = ?
            LIMIT 1
            """,
            (class_id, exam_type)
        )
        if existing_exam:
            raise ValueError(
                f"Exam type '{exam_type}' already exists for class {class_id}"
            )

        sql = """
            INSERT INTO exams
            (class_id, name, exam_type, max_score, exam_date, description)
            VALUES (?, ?, ?, ?, ?, ?)
        """
        exam_date_str = exam_date.isoformat() if exam_date else None
        cursor = self.db.execute(
            sql,
            (class_id, name, exam_type, resolved_max_score, exam_date_str, description)
        )

        row = self.db.fetchone(
            "SELECT * FROM exams WHERE id = ?",
            (cursor.lastrowid,)
        )

        return self._row_to_exam(row)

    def record_exam_score(
        self,
        exam_id: int,
        student_id: int,
        score: float,
        recorded_by: int,
        note: Optional[str] = None
    ) -> ExamScore:
        """
        記錄考試分數

        Args:
            exam_id: 考試 ID
            student_id: 學生 ID
            score: 分數
            recorded_by: 記錄者 ID
            note: 備註

        Returns:
            考試成績物件
        """
        exam = self.db.fetchone(
            "SELECT class_id, max_score FROM exams WHERE id = ?",
            (exam_id,)
        )
        if not exam:
            raise ValueError(f"Exam {exam_id} does not exist")

        self._ensure_semester_unlocked(exam["class_id"])
        self._ensure_student_enrolled(exam["class_id"], student_id)
        validated_score = float(score)
        max_score = float(exam["max_score"])
        if validated_score < 0 or validated_score > max_score:
            raise ValueError(f"Score must be between 0 and {max_score}")

        sql = """
            INSERT INTO exam_scores
            (exam_id, student_id, score, note, recorded_by)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(exam_id, student_id) DO UPDATE SET
                score = excluded.score,
                note = excluded.note,
                recorded_by = excluded.recorded_by,
                updated_at = CURRENT_TIMESTAMP
        """
        self.db.execute(sql, (exam_id, student_id, validated_score, note, recorded_by))

        # 取得記錄
        row = self.db.fetchone(
            """
            SELECT * FROM exam_scores
            WHERE exam_id = ? AND student_id = ?
            """,
            (exam_id, student_id)
        )

        return self._row_to_exam_score(row)

    def get_student_exam_score(
        self,
        class_id: int,
        student_id: int,
        exam_type: str
    ) -> Optional[float]:
        """
        取得學生的考試成績

        Args:
            class_id: 班級 ID
            student_id: 學生 ID
            exam_type: 考試類型（'midterm' or 'final'）

        Returns:
            考試分數或 None（如果找不到）
        """
        result = self.get_student_exam_result(class_id, student_id, exam_type)
        return result.score if result else None

    def get_student_exam_result(
        self,
        class_id: int,
        student_id: int,
        exam_type: str
    ) -> Optional[StudentExamResult]:
        """取得學生的考試成績與對應滿分資訊。"""
        exam_type = self._validate_exam_type(exam_type)
        sql = """
            SELECT
                e.id AS exam_id,
                e.name,
                e.exam_type,
                e.max_score,
                es.score
            FROM exam_scores es
            INNER JOIN exams e ON es.exam_id = e.id
            WHERE e.class_id = ? AND e.exam_type = ? AND es.student_id = ?
            ORDER BY e.created_at DESC, e.id DESC, es.updated_at DESC, es.id DESC
            LIMIT 1
        """
        row = self.db.fetchone(sql, (class_id, exam_type, student_id))
        if not row:
            return None

        return StudentExamResult(
            exam_id=row["exam_id"],
            name=row["name"],
            exam_type=row["exam_type"],
            score=float(row["score"]),
            max_score=float(row["max_score"]),
        )

    def get_latest_exam(self, class_id: int, exam_type: str) -> Optional[Exam]:
        """取得班級最新一筆同類型考試。"""
        exam_type = self._validate_exam_type(exam_type)
        row = self.db.fetchone(
            """
            SELECT *
            FROM exams
            WHERE class_id = ? AND exam_type = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            """,
            (class_id, exam_type)
        )
        return self._row_to_exam(row) if row else None

    def get_default_exam_max_score(self, class_id: int, exam_type: str) -> float:
        """取得班級預設的考試滿分。"""
        exam_type = self._validate_exam_type(exam_type)
        row = self.db.fetchone(
            """
            SELECT midterm_max_score, final_max_score
            FROM classes
            WHERE id = ?
            """,
            (class_id,)
        )
        if not row:
            raise ValueError(f"Class {class_id} does not exist")

        if exam_type == "midterm":
            return float(row["midterm_max_score"] or 100.0)
        if exam_type == "final":
            return float(row["final_max_score"] or 100.0)
        return 100.0  # workshop 等其他類型無班級層級預設，使用 100

    # ========== 權重設定 ==========

    def set_grade_weight(
        self,
        class_id: int,
        category: str,
        weight: float
    ) -> GradeWeight:
        """
        設定成績權重

        Args:
            class_id: 班級 ID
            category: 類別（'interaction', 'assignment', 'midterm', 'final'）
            weight: 權重（0-100）

        Returns:
            權重設定物件

        Raises:
            SemesterLockedError: 班級學期已結算鎖定
        """
        self._ensure_semester_unlocked(class_id)
        self._ensure_class_exists(class_id)

        sql = """
            INSERT INTO grade_weights (class_id, category, weight)
            VALUES (?, ?, ?)
            ON CONFLICT(class_id, category) DO UPDATE SET
                weight = excluded.weight,
                updated_at = CURRENT_TIMESTAMP
        """
        self.db.execute(sql, (class_id, category, weight))

        row = self.db.fetchone(
            """
            SELECT * FROM grade_weights
            WHERE class_id = ? AND category = ?
            """,
            (class_id, category)
        )

        return self._row_to_grade_weight(row)

    def get_class_weights(self, class_id: int) -> dict[str, float]:
        """
        取得班級的權重設定

        Args:
            class_id: 班級 ID

        Returns:
            權重字典
        """
        sql = "SELECT category, weight FROM grade_weights WHERE class_id = ?"
        rows = self.db.fetchall(sql, (class_id,))

        return {row["category"]: float(row["weight"]) for row in rows}

    # ========== 成績摘要 ==========

    def get_student_grade_summary(
        self,
        class_id: int,
        student_id: int
    ) -> Optional[StudentGradeSummary]:
        """
        取得學生的成績摘要（各項目皆為百分制）

        缺考/缺交政策：班上有該項目但學生沒有成績時計 0 分；
        班上完全沒有該項目時欄位為 None（總成績不計入該權重）。

        Args:
            class_id: 班級 ID
            student_id: 學生 ID

        Returns:
            成績摘要（total_score 需另呼叫 with_total 計算），學生不存在時為 None
        """
        row = self.db.fetchone(
            "SELECT * FROM students WHERE id = ?", (student_id,)
        )
        if not row:
            return None

        student = Student(
            id=row["id"],
            student_id=row["student_id"],
            name=row["name"],
            department=row["department"],
            email=row["email"],
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )

        has_interactions = self.db.fetchone(
            "SELECT 1 FROM daily_interactions WHERE class_id = ? LIMIT 1",
            (class_id,)
        )
        interaction_score = (
            self.get_student_interaction_score(class_id, student_id)
            if has_interactions else None
        )

        return StudentGradeSummary(
            student=student,
            interaction_score=interaction_score,
            worksheet_score=self.get_student_assignment_average(class_id, student_id, category="worksheet"),
            assignment_score=self.get_student_assignment_average(class_id, student_id, category="assignment"),
            midterm_score=self._exam_percentage_or_zero(class_id, student_id, "midterm"),
            final_score=self._exam_percentage_or_zero(class_id, student_id, "final"),
            workshop_score=self._exam_percentage_or_zero(class_id, student_id, "workshop"),
            total_score=None,
        )

    def _exam_percentage_or_zero(
        self,
        class_id: int,
        student_id: int,
        exam_type: str
    ) -> Optional[float]:
        """考試百分制分數；缺考計 0，班上沒有該考試時為 None。"""
        if not self.get_latest_exam(class_id, exam_type):
            return None
        result = self.get_student_exam_result(class_id, student_id, exam_type)
        return result.percentage_score() if result else 0.0

    # ========== 輔助方法 ==========

    def _row_to_daily_interaction(self, row) -> DailyInteraction:
        """將資料列轉換為 DailyInteraction 物件"""
        return DailyInteraction(
            id=row["id"],
            class_id=row["class_id"],
            student_id=row["student_id"],
            date=date.fromisoformat(row["date"]),
            score=float(row["score"]),
            note=row["note"],
            week_number=row["week_number"],
            recorded_by=row["recorded_by"],
            created_at=datetime.fromisoformat(row["created_at"])
        )

    def _row_to_assignment(self, row) -> Assignment:
        """將資料列轉換為 Assignment 物件"""
        return Assignment(
            id=row["id"],
            class_id=row["class_id"],
            name=row["name"],
            max_score=float(row["max_score"]),
            weight=float(row["weight"]),
            due_date=date.fromisoformat(row["due_date"]) if row["due_date"] else None,
            description=row["description"],
            created_at=datetime.fromisoformat(row["created_at"]),
            category=row["category"],
            lesson_date=date.fromisoformat(row["lesson_date"]) if row["lesson_date"] else None,
        )

    def _row_to_assignment_score(self, row) -> AssignmentScore:
        """將資料列轉換為 AssignmentScore 物件"""
        return AssignmentScore(
            id=row["id"],
            assignment_id=row["assignment_id"],
            student_id=row["student_id"],
            score=float(row["score"]),
            note=row["note"],
            recorded_by=row["recorded_by"],
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )

    def _row_to_exam(self, row) -> Exam:
        """將資料列轉換為 Exam 物件"""
        return Exam(
            id=row["id"],
            class_id=row["class_id"],
            name=row["name"],
            exam_type=row["exam_type"],
            max_score=float(row["max_score"]),
            exam_date=date.fromisoformat(row["exam_date"]) if row["exam_date"] else None,
            description=row["description"],
            created_at=datetime.fromisoformat(row["created_at"])
        )

    def _row_to_exam_score(self, row) -> ExamScore:
        """將資料列轉換為 ExamScore 物件"""
        return ExamScore(
            id=row["id"],
            exam_id=row["exam_id"],
            student_id=row["student_id"],
            score=float(row["score"]),
            note=row["note"],
            recorded_by=row["recorded_by"],
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )

    def _row_to_grade_weight(self, row) -> GradeWeight:
        """將資料列轉換為 GradeWeight 物件"""
        return GradeWeight(
            id=row["id"],
            class_id=row["class_id"],
            category=row["category"],
            weight=float(row["weight"]),
            created_at=datetime.fromisoformat(row["created_at"]),
            updated_at=datetime.fromisoformat(row["updated_at"])
        )

    def _ensure_class_exists(self, class_id: int) -> None:
        """確認班級存在。"""
        class_row = self.db.fetchone(
            "SELECT id FROM classes WHERE id = ?",
            (class_id,)
        )
        if not class_row:
            raise ValueError(f"Class {class_id} does not exist")

    def _ensure_student_enrolled(self, class_id: int, student_id: int) -> None:
        """確認學生已選修該班級。"""
        self._ensure_class_exists(class_id)

        enrollment = self.db.fetchone(
            """
            SELECT 1
            FROM class_students
            WHERE class_id = ? AND student_id = ?
            """,
            (class_id, student_id)
        )
        if not enrollment:
            raise ValueError(f"Student {student_id} is not enrolled in class {class_id}")

    def _validate_exam_type(self, exam_type: str) -> str:
        """驗證考試類型。"""
        if exam_type not in {"midterm", "final", "workshop"}:
            raise ValueError(f"Invalid exam_type: {exam_type}")
        return exam_type

    def _validate_max_score(self, max_score: float) -> float:
        """驗證滿分設定。"""
        score = float(max_score)
        if score <= 0:
            raise ValueError("max_score must be greater than 0")
        return score

    # ========== 出缺席記錄 ==========

    def add_attendance_record(
        self,
        class_id: int,
        student_id: int,
        date: date,
        record_type: str,
        recorded_by: int,
        note: Optional[str] = None
    ) -> AttendanceRecord:
        """
        新增出缺席記錄

        Args:
            class_id: 班級 ID
            student_id: 學生 ID
            date: 日期
            record_type: 記錄類型（'absent' or 'late'）
            recorded_by: 記錄者 ID
            note: 備註

        Returns:
            出缺席記錄物件

        Raises:
            ValueError: 如果參數無效
        """
        self._ensure_semester_unlocked(class_id)

        # 驗證 record_type
        if record_type not in ['absent', 'late', 'leave']:
            raise ValueError(f"Invalid record_type: {record_type}. Must be 'absent', 'late' or 'leave'")

        # 驗證日期不是未來
        from datetime import date as date_class
        today = date_class.today()
        if date > today:
            raise ValueError(f"Cannot record attendance for future dates. Date: {date}, Today: {today}")

        # 驗證班級存在
        class_check = self.db.fetchone("SELECT id FROM classes WHERE id = ?", (class_id,))
        if not class_check:
            raise ValueError(f"Class {class_id} does not exist")

        # 驗證學生存在且在班級中
        student_check = self.db.fetchone(
            """
            SELECT cs.id FROM class_students cs
            WHERE cs.class_id = ? AND cs.student_id = ?
            """,
            (class_id, student_id)
        )
        if not student_check:
            raise ValueError(f"Student {student_id} is not enrolled in class {class_id}")

        # 自動計算週次
        week_number = self.get_current_week(class_id, date)

        sql = """
            INSERT INTO attendance_records
            (class_id, student_id, date, record_type, week_number, note, recorded_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(class_id, student_id, date, record_type) DO UPDATE SET
                note = excluded.note,
                recorded_by = excluded.recorded_by,
                week_number = excluded.week_number
        """
        self.db.execute(
            sql,
            (class_id, student_id, date.isoformat(), record_type, week_number, note, recorded_by)
        )

        # 取得記錄
        row = self.db.fetchone(
            """
            SELECT * FROM attendance_records
            WHERE class_id = ? AND student_id = ? AND date = ? AND record_type = ?
            """,
            (class_id, student_id, date.isoformat(), record_type)
        )

        return self._row_to_attendance_record(row)

    def get_attendance_by_week(
        self,
        class_id: int,
        week_number: int
    ) -> list[tuple[Student, AttendanceRecord]]:
        """
        取得指定週次的出缺席記錄

        Args:
            class_id: 班級 ID
            week_number: 週次

        Returns:
            學生和出缺席記錄的 tuple 列表
        """
        sql = """
            SELECT
                s.id as student_id,
                s.student_id as student_number,
                s.name as student_name,
                s.department,
                s.email,
                s.created_at as student_created_at,
                s.updated_at as student_updated_at,
                ar.id as record_id,
                ar.class_id,
                ar.student_id as record_student_id,
                ar.date,
                ar.record_type,
                ar.week_number,
                ar.note,
                ar.recorded_by,
                ar.created_at as record_created_at
            FROM attendance_records ar
            INNER JOIN students s ON ar.student_id = s.id
            WHERE ar.class_id = ? AND ar.week_number = ?
            ORDER BY ar.created_at DESC
        """
        rows = self.db.fetchall(sql, (class_id, week_number))

        results = []
        for row in rows:
            student = Student(
                id=row["student_id"],
                student_id=row["student_number"],
                name=row["student_name"],
                department=row["department"],
                email=row["email"],
                created_at=datetime.fromisoformat(row["student_created_at"]),
                updated_at=datetime.fromisoformat(row["student_updated_at"])
            )
            record = AttendanceRecord(
                id=row["record_id"],
                class_id=row["class_id"],
                student_id=row["record_student_id"],
                date=date.fromisoformat(row["date"]),
                record_type=row["record_type"],
                week_number=row["week_number"],
                note=row["note"],
                recorded_by=row["recorded_by"],
                created_at=datetime.fromisoformat(row["record_created_at"])
            )
            results.append((student, record))

        return results

    def get_student_attendance(
        self,
        class_id: int,
        student_id: int
    ) -> dict[str, int]:
        """
        取得學生的出缺席統計

        Args:
            class_id: 班級 ID
            student_id: 學生 ID

        Returns:
            統計字典，包含 absent_count, late_count, total_count
        """
        sql = """
            SELECT
                SUM(CASE WHEN record_type = 'absent' THEN 1 ELSE 0 END) as absent_count,
                SUM(CASE WHEN record_type = 'late' THEN 1 ELSE 0 END) as late_count,
                COUNT(*) as total_count
            FROM attendance_records
            WHERE class_id = ? AND student_id = ?
        """
        row = self.db.fetchone(sql, (class_id, student_id))

        return {
            "absent_count": row["absent_count"] or 0,
            "late_count": row["late_count"] or 0,
            "total_count": row["total_count"] or 0
        }

    def delete_attendance_record(self, record_id: int) -> bool:
        """
        刪除出缺席記錄

        Args:
            record_id: 記錄 ID

        Returns:
            是否成功刪除

        Raises:
            SemesterLockedError: 記錄所屬班級的學期已結算鎖定
        """
        row = self.db.fetchone(
            "SELECT class_id FROM attendance_records WHERE id = ?",
            (record_id,)
        )
        if not row:
            return False

        self._ensure_semester_unlocked(row["class_id"])

        cursor = self.db.execute(
            "DELETE FROM attendance_records WHERE id = ?",
            (record_id,)
        )
        return cursor.rowcount > 0

    def _row_to_attendance_record(self, row) -> AttendanceRecord:
        """將資料列轉換為 AttendanceRecord 物件"""
        return AttendanceRecord(
            id=row["id"],
            class_id=row["class_id"],
            student_id=row["student_id"],
            date=date.fromisoformat(row["date"]),
            record_type=row["record_type"],
            week_number=row["week_number"],
            note=row["note"],
            recorded_by=row["recorded_by"],
            created_at=datetime.fromisoformat(row["created_at"])
        )
