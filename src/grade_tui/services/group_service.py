"""
分組相關服務
"""
from datetime import datetime
from typing import Optional
from pathlib import Path

import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side

from ..database.connection import DatabaseConnection, get_db
from ..database.models import Group, GroupMember, Student


class GroupService:
    """分組服務"""

    def __init__(self, db: Optional[DatabaseConnection] = None):
        """
        初始化分組服務

        Args:
            db: 資料庫連線（可選，預設使用全域連線）
        """
        self.db = db or get_db()

    def create_season_ai_workflow_groups(self, class_id: int) -> list[Group]:
        """
        執行 Season AI Workflow 分組

        規則：
        1. 使用公式 (學號後三碼 ÷ 2) mod 10 計算基本組別
        2. 自動平衡各組人數至 5-6 人

        Args:
            class_id: 班級 ID

        Returns:
            建立的分組列表
        """
        # 清除現有分組
        self.clear_groups(class_id)

        # 取得班級所有學生
        sql = """
            SELECT s.* FROM students s
            INNER JOIN class_students cs ON s.id = cs.student_id
            WHERE cs.class_id = ?
            ORDER BY s.student_id
        """
        rows = self.db.fetchall(sql, (class_id,))

        if not rows:
            raise ValueError("班級中沒有學生")

        # 將學生按基本規則分組
        groups_dict = {i: [] for i in range(10)}
        for row in rows:
            student_id = row["student_id"]
            group_num = self._calculate_group(student_id)
            groups_dict[group_num].append({
                "id": row["id"],
                "student_id": student_id,
                "name": row["name"],
                "is_adjusted": False
            })

        # 平衡各組人數
        groups_dict = self._balance_groups(groups_dict)

        # 建立分組並新增成員
        created_groups = []
        for group_num in range(10):
            members = groups_dict[group_num]
            if not members:
                continue

            # 建立分組
            group = self._create_group(
                class_id=class_id,
                name=f"第 {group_num} 組",
                description=f"Season AI Workflow 自動分組（{len(members)} 人）"
            )
            created_groups.append(group)

            # 新增成員
            for member in members:
                self._add_member(
                    group_id=group.id,
                    student_id=member["id"],
                    is_adjusted=member["is_adjusted"]
                )

        return created_groups

    def _calculate_group(self, student_id: str) -> int:
        """
        計算學生應屬的組別（Season AI Workflow 規則）

        Args:
            student_id: 學號

        Returns:
            組別編號 (0-9)
        """
        last_three = int(student_id[-3:])
        return (last_three // 2) % 10

    def _balance_groups(self, groups: dict[int, list]) -> dict[int, list]:
        """
        平衡各組人數（將多人組的最後幾位移到少人組）

        Args:
            groups: 各組學生列表

        Returns:
            平衡後的分組
        """
        for group_num in range(10):
            groups.setdefault(group_num, [])

        student_count = sum(len(members) for members in groups.values())
        target_group_count = min(10, student_count)

        if target_group_count == 0:
            return groups

        non_empty_groups = [group_num for group_num in range(10) if groups[group_num]]
        empty_groups = [group_num for group_num in range(10) if not groups[group_num]]
        balanced_group_nums = non_empty_groups + empty_groups[:target_group_count - len(non_empty_groups)]

        while True:
            sizes = {group_num: len(groups[group_num]) for group_num in balanced_group_nums}
            max_group = max(balanced_group_nums, key=lambda group_num: (sizes[group_num], group_num))
            min_group = min(balanced_group_nums, key=lambda group_num: (sizes[group_num], group_num))

            # 如果最大組和最小組相差 <= 1，已平衡
            if sizes[max_group] - sizes[min_group] <= 1:
                break

            # 移動最後一位（按學號排序）
            student = groups[max_group].pop()
            student["is_adjusted"] = True
            groups[min_group].append(student)

        return groups

    def _create_group(
        self,
        class_id: int,
        name: str,
        description: Optional[str] = None
    ) -> Group:
        """
        建立分組

        Args:
            class_id: 班級 ID
            name: 分組名稱
            description: 分組說明

        Returns:
            建立的分組物件
        """
        sql = """
            INSERT INTO groups (class_id, name, description)
            VALUES (?, ?, ?)
        """
        cursor = self.db.execute(sql, (class_id, name, description))

        # 取得新建立的分組
        row = self.db.fetchone(
            "SELECT * FROM groups WHERE id = ?",
            (cursor.lastrowid,)
        )

        return Group(
            id=row["id"],
            class_id=row["class_id"],
            name=row["name"],
            description=row["description"],
            created_at=datetime.fromisoformat(row["created_at"])
        )

    def _add_member(
        self,
        group_id: int,
        student_id: int,
        is_adjusted: bool = False
    ) -> GroupMember:
        """
        新增分組成員

        Args:
            group_id: 分組 ID
            student_id: 學生 ID
            is_adjusted: 是否為手動調整

        Returns:
            分組成員物件
        """
        sql = """
            INSERT INTO group_members (group_id, student_id, is_adjusted)
            VALUES (?, ?, ?)
        """
        cursor = self.db.execute(sql, (group_id, student_id, is_adjusted))

        # 取得新建立的成員記錄
        row = self.db.fetchone(
            "SELECT * FROM group_members WHERE id = ?",
            (cursor.lastrowid,)
        )

        return GroupMember(
            id=row["id"],
            group_id=row["group_id"],
            student_id=row["student_id"],
            is_adjusted=bool(row["is_adjusted"]),
            joined_at=datetime.fromisoformat(row["joined_at"])
        )

    def get_groups(self, class_id: int) -> list[Group]:
        """
        取得班級所有分組

        Args:
            class_id: 班級 ID

        Returns:
            分組列表
        """
        sql = """
            SELECT * FROM groups
            WHERE class_id = ?
            ORDER BY name
        """
        rows = self.db.fetchall(sql, (class_id,))

        return [
            Group(
                id=row["id"],
                class_id=row["class_id"],
                name=row["name"],
                description=row["description"],
                created_at=datetime.fromisoformat(row["created_at"])
            )
            for row in rows
        ]

    def get_group_members(self, group_id: int) -> list[tuple[Student, GroupMember]]:
        """
        取得分組成員

        Args:
            group_id: 分組 ID

        Returns:
            (學生, 成員記錄) 元組列表
        """
        sql = """
            SELECT
                s.id AS student_pk_id,
                s.student_id AS student_number,
                s.name AS student_name,
                s.department AS student_department,
                s.email AS student_email,
                s.created_at AS student_created_at,
                s.updated_at AS student_updated_at,
                gm.id AS group_member_id,
                gm.group_id AS group_member_group_id,
                gm.student_id AS group_member_student_id,
                gm.is_adjusted AS group_member_is_adjusted,
                gm.joined_at AS group_member_joined_at
            FROM group_members gm
            INNER JOIN students s ON gm.student_id = s.id
            WHERE gm.group_id = ?
            ORDER BY s.student_id
        """
        rows = self.db.fetchall(sql, (group_id,))

        result = []
        for row in rows:
            student = Student(
                id=row["student_pk_id"],
                student_id=row["student_number"],
                name=row["student_name"],
                department=row["student_department"],
                email=row["student_email"],
                created_at=datetime.fromisoformat(row["student_created_at"]),
                updated_at=datetime.fromisoformat(row["student_updated_at"])
            )

            member = GroupMember(
                id=row["group_member_id"],
                group_id=row["group_member_group_id"],
                student_id=row["group_member_student_id"],
                is_adjusted=bool(row["group_member_is_adjusted"]),
                joined_at=datetime.fromisoformat(row["group_member_joined_at"])
            )

            result.append((student, member))

        return result

    def clear_groups(self, class_id: int) -> int:
        """
        清除班級的所有分組

        Args:
            class_id: 班級 ID

        Returns:
            刪除的分組數量
        """
        sql = "DELETE FROM groups WHERE class_id = ?"
        cursor = self.db.execute(sql, (class_id,))
        return cursor.rowcount

    def has_groups(self, class_id: int) -> bool:
        """
        檢查班級是否已有分組

        Args:
            class_id: 班級 ID

        Returns:
            是否已有分組
        """
        sql = "SELECT COUNT(*) as count FROM groups WHERE class_id = ?"
        row = self.db.fetchone(sql, (class_id,))
        return row["count"] > 0

    def export_to_excel(self, class_id: int, excel_path: Path) -> dict:
        """
        將分組結果匯出到 Excel（單一工作表）

        Args:
            class_id: 班級 ID
            excel_path: Excel 檔案路徑

        Returns:
            匯出結果字典 {
                "exported_count": 匯出的組別數量,
                "total_students": 總學生數,
                "excel_path": Excel 檔案路徑
            }
        """
        # 取得所有分組
        groups = self.get_groups(class_id)

        if not groups:
            raise ValueError("沒有分組資料可匯出")

        try:
            excel_path.parent.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise ValueError(f"無法建立匯出目錄: {excel_path.parent}") from exc

        # 建立 Excel 工作簿
        workbook = openpyxl.Workbook()
        sheet = workbook.active
        sheet.title = "分組名單"

        # 樣式定義
        header_fill = PatternFill(start_color="4472C4", end_color="4472C4", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF", size=12)
        adjusted_fill = PatternFill(start_color="FFE699", end_color="FFE699", fill_type="solid")
        border = Border(
            left=Side(style='thin'),
            right=Side(style='thin'),
            top=Side(style='thin'),
            bottom=Side(style='thin')
        )

        # 設定欄寬
        sheet.column_dimensions['A'].width = 12
        sheet.column_dimensions['B'].width = 15
        sheet.column_dimensions['C'].width = 12
        sheet.column_dimensions['D'].width = 20
        sheet.column_dimensions['E'].width = 12

        # 標題
        sheet.cell(row=1, column=1, value="Season AI Workflow 分組名單").font = Font(bold=True, size=14)
        sheet.cell(row=2, column=1, value=f"建立時間: {datetime.now().strftime('%Y-%m-%d %H:%M')}")

        # 表頭
        headers = ["組別", "學號", "姓名", "系所", "備註"]
        for col_idx, header in enumerate(headers, 1):
            cell = sheet.cell(row=4, column=col_idx, value=header)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal='center', vertical='center')
            cell.border = border

        # 寫入所有分組資料
        current_row = 5
        total_students = 0
        total_adjusted = 0

        for group in groups:
            members = self.get_group_members(group.id)

            for student, member in members:
                # 組別
                cell = sheet.cell(row=current_row, column=1, value=group.name)
                cell.border = border
                cell.alignment = Alignment(horizontal='center')

                # 學號
                cell = sheet.cell(row=current_row, column=2, value=student.student_id)
                cell.border = border
                cell.alignment = Alignment(horizontal='center')

                # 姓名
                cell = sheet.cell(row=current_row, column=3, value=student.name)
                cell.border = border
                cell.alignment = Alignment(horizontal='center')

                # 系所
                cell = sheet.cell(row=current_row, column=4, value=student.department)
                cell.border = border

                # 備註（手動調整標記）
                note = "手動調整" if member.is_adjusted else ""
                cell = sheet.cell(row=current_row, column=5, value=note)
                cell.border = border
                cell.alignment = Alignment(horizontal='center')

                # 如果是手動調整，標記背景色
                if member.is_adjusted:
                    for col in range(1, 6):
                        sheet.cell(row=current_row, column=col).fill = adjusted_fill
                    total_adjusted += 1

                current_row += 1
                total_students += 1

        # 統計資訊
        summary_row = current_row + 1
        sheet.cell(row=summary_row, column=1, value="統計").font = Font(bold=True)
        sheet.cell(row=summary_row, column=2, value=f"總計: {total_students} 人").font = Font(bold=True)
        sheet.cell(row=summary_row, column=3, value=f"組別: {len(groups)} 組").font = Font(bold=True)

        if total_adjusted > 0:
            sheet.cell(row=summary_row + 1, column=1, value="手動調整").font = Font(bold=True)
            sheet.cell(row=summary_row + 1, column=2, value=f"{total_adjusted} 人").font = Font(bold=True)

        # 凍結表頭
        sheet.freeze_panes = "A5"

        # 儲存檔案
        workbook.save(excel_path)
        workbook.close()

        return {
            "exported_count": len(groups),
            "total_students": total_students,
            "excel_path": str(excel_path)
        }
