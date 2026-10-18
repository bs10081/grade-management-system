"""
資料模型定義
"""
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Optional


@dataclass(frozen=True)
class User:
    """使用者（教師/助教）"""
    id: int
    username: str
    display_name: str
    role: str  # 'teacher' or 'assistant'
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class Class:
    """班級/課程"""
    id: int
    name: str
    year: int
    semester: int
    description: Optional[str]
    semester_start_date: Optional[date]
    total_weeks: int
    midterm_max_score: float
    final_max_score: float
    is_locked: bool
    locked_at: Optional[datetime]
    locked_by: Optional[int]
    created_by: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class Student:
    """學生"""
    id: int
    student_id: str  # 9位學號
    name: str
    department: str  # 系所年級
    email: Optional[str]
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class ClassStudent:
    """班級-學生關聯"""
    id: int
    class_id: int
    student_id: int
    enrolled_at: datetime


@dataclass(frozen=True)
class GradeWeight:
    """成績權重設定"""
    id: int
    class_id: int
    category: str  # 'interaction', 'assignment', 'midterm', 'final'
    weight: float  # 0-100
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class DailyInteraction:
    """課堂互動記錄"""
    id: int
    class_id: int
    student_id: int
    date: date
    score: float
    note: Optional[str]
    week_number: Optional[int]
    recorded_by: int
    created_at: datetime


@dataclass(frozen=True)
class Assignment:
    """作業定義"""
    id: int
    class_id: int
    name: str
    max_score: float
    weight: float
    due_date: Optional[date]
    description: Optional[str]
    created_at: datetime
    category: str = 'assignment'  # 'assignment' 作業 / 'worksheet' 學習單
    lesson_date: Optional[date] = None  # 上課日期（學習單用：當日請假則 bypass 該份）


@dataclass(frozen=True)
class AssignmentScore:
    """作業成績"""
    id: int
    assignment_id: int
    student_id: int
    score: float
    note: Optional[str]
    recorded_by: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class Exam:
    """考試定義"""
    id: int
    class_id: int
    name: str
    exam_type: str  # 'midterm' or 'final'
    max_score: float
    exam_date: Optional[date]
    description: Optional[str]
    created_at: datetime


@dataclass(frozen=True)
class ExamScore:
    """考試成績"""
    id: int
    exam_id: int
    student_id: int
    score: float
    note: Optional[str]
    recorded_by: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class StudentExamResult:
    """學生考試成績與對應考試資訊"""
    exam_id: int
    name: str
    exam_type: str
    score: float
    max_score: float

    def percentage_score(self) -> float:
        """將原始分數換算為百分制分數。"""
        if self.max_score <= 0:
            return 0.0
        return self.score / self.max_score * 100


@dataclass(frozen=True)
class AttendanceRecord:
    """出缺席記錄"""
    id: int
    class_id: int
    student_id: int
    date: date
    record_type: str  # 'absent'（曠課） / 'late'（遲到） / 'leave'（請假）
    week_number: Optional[int]
    note: Optional[str]
    recorded_by: int
    created_at: datetime


@dataclass(frozen=True)
class AuditLog:
    """審計日誌"""
    id: int
    table_name: str
    record_id: int
    action: str  # 'INSERT', 'UPDATE', 'DELETE'
    old_value: Optional[str]  # JSON
    new_value: Optional[str]  # JSON
    changed_by: int
    changed_at: datetime
    note: Optional[str]


@dataclass(frozen=True)
class StudentGradeSummary:
    """
    學生成績摘要（各項目皆為百分制）

    各欄位的 None 表示「班上沒有此項目」（該權重不計入總成績）；
    數值 0 表示「學生缺考/缺交，依政策計 0 分」。
    interaction_score 為累加的加分總點數，直接以 0-100 量綱計入。
    """
    student: Student
    interaction_score: Optional[float]  # 課堂互動總分
    worksheet_score: Optional[float]    # 學習單平均（百分制，缺交計 0）
    assignment_score: Optional[float]   # 作業平均（百分制，缺交計 0）
    midterm_score: Optional[float]      # 期中考（百分制，缺考計 0）
    final_score: Optional[float]        # 期末考（百分制，缺考計 0）
    workshop_score: Optional[float]     # AI Workshop 考試（百分制，缺考計 0）
    total_score: Optional[float]        # 總成績（加權後）

    def with_total(self, weights: dict[str, float]) -> "StudentGradeSummary":
        """
        計算學期總成績（系統中唯一的總成績公式）

        各成分以百分制計入；課堂互動為累加點數，計入前封顶 100。

        Args:
            weights: 權重字典 {'interaction': 10, 'assignment': 30, ...}

        Returns:
            包含總成績的新物件；班上沒有任何適用項目時 total_score 為 None
        """
        components = {
            "interaction": self.interaction_score,
            "worksheet": self.worksheet_score,
            "assignment": self.assignment_score,
            "midterm": self.midterm_score,
            "final": self.final_score,
            "workshop": self.workshop_score,
        }

        total = 0.0
        total_weight = 0.0
        for category, score in components.items():
            if score is None:
                continue
            # 課堂互動是累加點數、以 0-100 量綱計入；封顶 100，
            # 避免整學期超額加分把該成分推過 100 而讓總分超過 100。
            if category == "interaction":
                score = min(score, 100.0)
            weight = weights.get(category, 0.0)
            total += score * weight
            total_weight += weight

        final_total = total / total_weight if total_weight > 0 else None
        return replace(self, total_score=final_total)


@dataclass(frozen=True)
class Group:
    """分組"""
    id: int
    class_id: int
    name: str
    description: Optional[str]
    created_at: datetime


@dataclass(frozen=True)
class GroupMember:
    """分組成員"""
    id: int
    group_id: int
    student_id: int
    is_adjusted: bool  # 是否為手動調整
    joined_at: datetime
