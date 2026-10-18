"""Console 模式成績管理系統"""
from datetime import date
from typing import Optional
from pathlib import Path

from .database.connection import get_db, close_db
from .services.student import StudentService
from .services.grade import GradeService
from .services.class_service import ClassService
from .services.export import ExcelService
from .services.group_service import GroupService
from .services.audit_service import AuditService
from .services.email_service import EmailService


class ConsoleGradeSystem:
    """Console 成績管理系統"""

    def __init__(self):
        """初始化系統"""
        self.db = get_db()
        self.student_service = StudentService(self.db)
        self.grade_service = GradeService(self.db)
        self.class_service = ClassService(self.db)
        self.excel_service = ExcelService(self.db)
        self.group_service = GroupService(self.db)
        self.audit_service = AuditService(self.db)
        self.email_service = EmailService(self.db)
        self.current_class_id: int = self._load_or_select_class()
        self.current_user_id = 1   # 單人 CLI 固定；未來 Web 化時由 JWT 傳入

    def _load_or_select_class(self) -> int:
        """從 settings 讀取班級 ID；不存在或無效時自動選或互動選擇。"""
        saved_id = self.class_service.get_current_class_id()
        if saved_id and self.class_service.get_class(saved_id):
            return saved_id

        classes = self.class_service.list_classes()
        if len(classes) == 1:
            # 唯一班級，自動選取，不中斷使用者
            self.class_service.save_current_class_id(classes[0].id)
            return classes[0].id

        return self._switch_class(first_run=True)

    def _switch_class(self, first_run: bool = False) -> int:
        """列出所有班級讓使用者選擇，並持久化到 settings。"""
        classes = self.class_service.list_classes()
        if not classes:
            print("⚠ 找不到任何班級。請先匯入學生資料後重新啟動。")
            return 1

        if first_run:
            print("\n請選擇要操作的班級：")
        else:
            print("\n切換班級：")

        for i, cls in enumerate(classes, 1):
            print(f"  {i}. {cls.name} ({cls.year}學年 第{cls.semester}學期)")

        while True:
            try:
                choice = input(f"請輸入編號 (1-{len(classes)}): ").strip()
                idx = int(choice) - 1
                if 0 <= idx < len(classes):
                    selected = classes[idx]
                    self.class_service.save_current_class_id(selected.id)
                    print(f"✓ 已切換到：{selected.name}")
                    return selected.id
            except (ValueError, IndexError):
                pass
            print("輸入無效，請重新選擇")

    def run(self):
        """執行主程式"""
        print("\n" + "="*50)
        print("成績管理系統 - Console 模式")
        print("="*50)

        # 顯示當前班級資訊
        self._show_current_class()

        while True:
            choice = self._show_main_menu()

            if choice == "0":
                print("\n感謝使用，再見！")
                break

            try:
                if choice == "1":
                    self._interaction_mode()
                elif choice == "2":
                    self._assignment_mode()
                elif choice == "3":
                    self._exam_mode("midterm")
                elif choice == "4":
                    self._exam_mode("final")
                elif choice == "5":
                    self._query_student_grade()
                elif choice == "6":
                    self._set_weights()
                elif choice == "7":
                    self._sync_grades_to_excel()
                elif choice == "8":
                    self._view_interactions_by_week()
                elif choice == "9":
                    self._semester_settings()
                elif choice == "10":
                    self._group_mode()
                elif choice == "11":
                    self._class_statistics()
                elif choice == "12":
                    self._audit_log_query()
                elif choice == "13":
                    self._email_mode()
                elif choice.lower() == "c":
                    self.current_class_id = self._switch_class()
                else:
                    print("無效的選擇，請重新輸入")
            except Exception as e:
                # 單一功能出錯不應中斷整個系統
                print(f"\n✗ 功能執行失敗: {e}")
                import traceback
                traceback.print_exc()

    def _show_current_class(self):
        """顯示當前班級資訊（含切換提示）"""
        sql = "SELECT * FROM classes WHERE id = ?"
        row = self.db.fetchone(sql, (self.current_class_id,))
        if row:
            print(f"\n目前班級: {row['name']} ({row['year']}學年 第{row['semester']}學期)  [輸入 c 可切換]")

    def _show_main_menu(self) -> str:
        """顯示主選單並取得使用者選擇"""
        print("\n" + "="*50)
        print("主選單")
        print("="*50)
        print("1. 課堂互動加分")
        print("2. 作業成績登記")
        print("3. 期中考成績")
        print("4. 期末考成績")
        print("5. 查詢學生成績")
        print("6. 設定權重")
        print("7. 同步成績到 Excel")
        print("8. 查看加分記錄（按週）")
        print("9. 學期設定")
        print("10. Season AI Workflow 分組")
        print("11. 班級統計")
        print("12. 稽核日誌查詢")
        print("13. 成績通知信")
        print("c.  切換班級")
        print("0.  離開")
        print("="*50)
        return input("請選擇: ").strip()

    def _select_student(self, keyword: str) -> Optional['Student']:
        """
        搜尋並選擇學生

        Args:
            keyword: 學號或姓名關鍵字

        Returns:
            選擇的學生，或 None（找不到/取消）
        """
        students = self.student_service.search_students(keyword)

        if not students:
            print(f"✗ 找不到學號: {keyword}")
            return None

        if len(students) == 1:
            return students[0]

        # 多個結果，顯示選擇列表
        print(f"\n找到 {len(students)} 名學生:")
        for i, s in enumerate(students, 1):
            print(f"  {i}. {s.student_id} - {s.name} ({s.department})")

        choice = input("請選擇編號 (0 取消): ").strip()

        try:
            idx = int(choice)
            if idx == 0:
                return None
            if 1 <= idx <= len(students):
                return students[idx - 1]
        except ValueError:
            pass

        print("✗ 無效的選擇")
        return None

    def _select_week_for_interaction(self, current_week: Optional[int]) -> tuple[Optional[int], Optional[date]]:
        """
        選擇要操作的週次

        Args:
            current_week: 目前週次

        Returns:
            (週次, 對應日期) 或 (None, None) 表示取消
        """
        if not current_week:
            # 沒有設定學期開始日期，仍然允許加分，但沒有週次資訊
            print("\n提示: 尚未設定學期開始日期（請至「8. 學期設定」設定）")
            return None, date.today()

        print(f"\n目前: 第 {current_week} 週")
        print("1. 本週加分（預設）")
        print("2. 補登過去週次")
        print("3. 登記缺席/遲到")
        print("0. 返回主選單")

        choice = input("\n請選擇: ").strip()

        if choice == "0":
            return None, None
        elif choice == "2":
            return self._select_past_week()
        elif choice == "3":
            # 呼叫出缺席登記模式
            self._attendance_mode()
            return None, None
        else:
            # 預設選擇本週
            return current_week, date.today()

    def _select_past_week(self) -> tuple[Optional[int], Optional[date]]:
        """
        選擇過去週次進行補登

        Returns:
            (週次, 對應日期) 或 (None, None) 表示取消
        """
        # 取得每週摘要
        week_summary = self.grade_service.get_week_summary(self.current_class_id)
        current_week = self.grade_service.get_current_week(self.current_class_id)

        print("\n=== 選擇補登週次 ===")

        if week_summary:
            for week, count in sorted(week_summary.items()):
                current_marker = " ← 本週" if week == current_week else ""
                print(f"第 {week:2d} 週: {count} 筆記錄{current_marker}")

        # 取得總週數範圍
        class_info = self.class_service.get_class(self.current_class_id)
        total_weeks = class_info.total_weeks if class_info else 16
        max_week = current_week if current_week else total_weeks

        week_input = input(f"\n請輸入週次 (1-{max_week}, 0 取消): ").strip()

        try:
            week_number = int(week_input)
            if week_number == 0:
                return None, None
            if week_number < 1 or week_number > max_week:
                print(f"✗ 週次必須在 1 到 {max_week} 之間")
                return None, None

            # 計算該週的日期（使用該週的第一天）
            target_date = self.grade_service.get_date_for_week(self.current_class_id, week_number)
            if not target_date:
                print(f"✗ 無法計算第 {week_number} 週的日期")
                return None, None

            return week_number, target_date
        except ValueError:
            print("✗ 無效的輸入")
            return None, None

    def _interaction_mode(self):
        """課堂互動加分模式"""
        print("\n" + "="*50)
        print("課堂互動加分模式")
        print("="*50)

        # 選擇操作週次
        current_week = self.grade_service.get_current_week(self.current_class_id)
        selected_week, selected_date = self._select_week_for_interaction(current_week)

        if selected_date is None:
            return  # 使用者取消

        if selected_week:
            print(f"\n操作週次: 第 {selected_week} 週")
        print("輸入學號進行加分（按 Enter 返回主選單）\n")

        while True:
            student_id = input("學號: ").strip()
            if not student_id:
                break

            # 搜尋並選擇學生
            student = self._select_student(student_id)
            if not student:
                print()
                continue

            # 輸入分數
            score_input = input(f"分數 [{student.name}] (預設 +1): ").strip()
            try:
                score = float(score_input) if score_input else 1.0
            except ValueError:
                print("✗ 無效的分數\n")
                continue

            # 輸入備註
            note = input("備註 (可略過): ").strip() or None

            # 記錄加分
            try:
                interaction = self.grade_service.add_daily_interaction(
                    class_id=self.current_class_id,
                    student_id=student.id,
                    score=score,
                    recorded_by=self.current_user_id,
                    interaction_date=selected_date,  # 使用選擇的日期
                    note=note
                )

                # 顯示目前總分
                total = self.grade_service.get_student_interaction_score(
                    self.current_class_id,
                    student.id
                )

                if interaction.week_number:
                    week_info = f"第 {interaction.week_number} 週，"
                else:
                    week_info = ""
                    print("⚠ 此日期不在學期週次範圍，不會顯示於週次記錄")
                print(f"✓ {student.name} 加 {score:+.1f} 分 ({week_info}總計: {total:.1f})\n")
                self.audit_service.log(
                    self.current_user_id, "INSERT", "daily_interactions", interaction.id,
                    note=f"{student.name} +{score:+.1f}",
                )
            except Exception as e:
                print(f"✗ 記錄失敗: {e}\n")

    def _attendance_mode(self):
        """出缺席登記模式"""
        print("\n" + "="*50)
        print("登記出缺席 / 請假")
        print("="*50)

        # 取得目前週次
        current_week = self.grade_service.get_current_week(self.current_class_id)
        if current_week:
            print(f"\n目前: 第 {current_week} 週")

        # 選擇記錄類型
        print("\n記錄類型:")
        print("1. 缺席（曠課，仍計 0 分）")
        print("2. 遲到")
        print("3. 請假（bypass 當日學習單）")
        print("0. 返回")

        choice = input("\n請選擇: ").strip()

        if choice == "0":
            return
        elif choice == "1":
            record_type = "absent"
            type_name = "缺席"
        elif choice == "2":
            record_type = "late"
            type_name = "遲到"
        elif choice == "3":
            record_type = "leave"
            type_name = "請假"
        else:
            print("無效的選擇")
            return

        # 登記日期（請假須對應到學習單的「上課日期」，故允許指定過去日期）
        date_input = input("\n登記日期 (YYYY-MM-DD，預設今天): ").strip()
        if date_input:
            try:
                record_date = date.fromisoformat(date_input)
            except ValueError:
                print("無效的日期格式")
                return
        else:
            record_date = date.today()

        print(f"\n=== 登記{type_name}（{record_date.isoformat()}）===")
        print("輸入學號進行登記（輸入 0 結束）\n")

        while True:
            student_id = input("請輸入學號 (0 結束): ").strip()
            if student_id == "0":
                break

            if not student_id:
                continue

            # 搜尋並選擇學生
            student = self._select_student(student_id)
            if not student:
                print()
                continue

            # 輸入備註（可選）
            note = input(f"備註 (可略過): ").strip() or None

            # 記錄出缺席
            try:
                record = self.grade_service.add_attendance_record(
                    class_id=self.current_class_id,
                    student_id=student.id,
                    date=record_date,
                    record_type=record_type,
                    recorded_by=self.current_user_id,
                    note=note
                )

                week_info = f"（第 {record.week_number} 週）" if record.week_number else ""
                print(f"✓ 已記錄{type_name}: {student.name} {week_info}\n")
                self.audit_service.log(
                    self.current_user_id, "INSERT", "attendance_records", record.id,
                    note=f"{student.name} {type_name}",
                )
            except ValueError as e:
                # 輸入驗證錯誤（如無效的 record_type、未來日期、學生不在班級中等）
                print(f"✗ 輸入錯誤: {e}\n")
            except Exception as e:
                # 其他系統錯誤
                print(f"✗ 系統錯誤: {e}\n")
                import traceback
                traceback.print_exc()

        print("返回選單")

    def _assignment_mode(self):
        """作業成績登記模式"""
        print("\n" + "="*50)
        print("作業成績登記")
        print("="*50)

        # 列出現有作業
        sql = """
            SELECT id, name, max_score, due_date
            FROM assignments
            WHERE class_id = ?
            ORDER BY created_at DESC
        """
        assignments = self.db.fetchall(sql, (self.current_class_id,))

        if not assignments:
            print("\n尚未建立作業")
            create = input("是否建立新作業？(y/n): ").strip().lower()
            if create != "y":
                return
            self._create_assignment()
            return

        print("\n現有作業:")
        for i, asn in enumerate(assignments, 1):
            due = f" (截止: {asn['due_date']})" if asn['due_date'] else ""
            print(f"{i}. {asn['name']} (滿分: {asn['max_score']}{due})")

        print("0. 建立新作業")

        choice = input("\n請選擇作業編號: ").strip()

        if choice == "0":
            self._create_assignment()
            return

        try:
            idx = int(choice) - 1
            if idx < 0 or idx >= len(assignments):
                print("無效的選擇")
                return

            assignment = assignments[idx]
            self._record_assignment_scores(assignment)
        except ValueError:
            print("無效的輸入")

    def _create_assignment(self):
        """建立新作業 / 學習單"""
        print("\n建立新項目")

        # 選擇類別
        print("類別:")
        print("1. 作業")
        print("2. 學習單")
        cat_choice = input("請選擇 (預設 1): ").strip() or "1"
        if cat_choice == "1":
            category = "assignment"
            type_label = "作業"
        elif cat_choice == "2":
            category = "worksheet"
            type_label = "學習單"
        else:
            print("無效的選擇")
            return

        name = input(f"{type_label}名稱: ").strip()
        if not name:
            print("名稱不可為空")
            return

        try:
            max_score_input = input("滿分 (預設 100): ").strip()
            max_score = float(max_score_input) if max_score_input else 100.0

            weight_input = input("權重 (預設 1.0): ").strip()
            weight = float(weight_input) if weight_input else 1.0
        except ValueError:
            print("✗ 無效的數字")
            return

        if max_score <= 0 or weight <= 0:
            print("✗ 滿分與權重必須大於 0")
            return

        due_date_input = input("截止日期 (YYYY-MM-DD, 可略過): ").strip()
        due_date = None
        if due_date_input:
            try:
                due_date = date.fromisoformat(due_date_input)
            except ValueError:
                print("無效的日期格式")
                return

        # 學習單：詢問上課日期（請假 bypass 用）
        lesson_date = None
        if category == "worksheet":
            lesson_date_input = input(
                "上課日期 (YYYY-MM-DD，學生當日請假則 bypass 該份；可略過): "
            ).strip()
            if lesson_date_input:
                try:
                    lesson_date = date.fromisoformat(lesson_date_input)
                except ValueError:
                    print("無效的日期格式")
                    return
            else:
                print("⚠ 未設定上課日期，此學習單將無法套用請假 bypass")

        description = input("說明 (可略過): ").strip() or None

        try:
            assignment = self.grade_service.create_assignment(
                class_id=self.current_class_id,
                name=name,
                max_score=max_score,
                weight=weight,
                due_date=due_date,
                description=description,
                category=category,
                lesson_date=lesson_date
            )
            print(f"✓ {type_label}「{assignment.name}」建立成功")
            self.audit_service.log(
                self.current_user_id, "INSERT", "assignments", assignment.id,
                note=f"建立{type_label}「{assignment.name}」"
                     f"(滿分 {assignment.max_score:g}, 權重 {assignment.weight:g})",
            )
        except Exception as e:
            print(f"✗ 建立失敗: {e}")

    def _record_assignment_scores(self, assignment):
        """記錄作業分數"""
        print(f"\n記錄作業: {assignment['name']} (滿分: {assignment['max_score']})")
        print("輸入學號和分數（按 Enter 返回）\n")

        while True:
            student_id = input("學號: ").strip()
            if not student_id:
                break

            # 搜尋並選擇學生
            student = self._select_student(student_id)
            if not student:
                print()
                continue

            # 輸入分數
            score_input = input(f"分數 [{student.name}]: ").strip()
            if not score_input:
                print("✗ 分數不可為空\n")
                continue

            try:
                score = float(score_input)
                if score < 0 or score > assignment['max_score']:
                    print(f"✗ 分數必須在 0 到 {assignment['max_score']} 之間\n")
                    continue
            except ValueError:
                print("✗ 無效的分數\n")
                continue

            # 輸入備註
            note = input("備註 (可略過): ").strip() or None

            # 記錄分數
            try:
                self.grade_service.record_assignment_score(
                    assignment_id=assignment['id'],
                    student_id=student.id,
                    score=score,
                    recorded_by=self.current_user_id,
                    note=note
                )
                print(f"✓ {student.name} 的作業成績已記錄: {score}/{assignment['max_score']}\n")
                self.audit_service.log(
                    self.current_user_id, "INSERT", "assignment_scores", assignment["id"],
                    note=f"{student.name} {assignment['name']} {score}/{assignment['max_score']}",
                )
            except Exception as e:
                print(f"✗ 記錄失敗: {e}\n")

    def _exam_mode(self, exam_type: str):
        """考試成績模式"""
        exam_name = "期中考" if exam_type == "midterm" else "期末考"
        print("\n" + "="*50)
        print(f"{exam_name}成績登記")
        print("="*50)

        # 查詢是否已有此類型的考試
        exam = self.grade_service.get_latest_exam(self.current_class_id, exam_type)

        if not exam:
            print(f"\n尚未建立{exam_name}")
            create = input(f"是否建立{exam_name}？(y/n): ").strip().lower()
            if create != "y":
                return
            self._create_exam(exam_type)
            return

        print(f"\n考試: {exam.name} (滿分: {exam.max_score:g})")
        if exam.exam_date:
            print(f"日期: {exam.exam_date}")

        print("\n輸入學號和分數（按 Enter 返回）\n")

        while True:
            student_id = input("學號: ").strip()
            if not student_id:
                break

            # 搜尋並選擇學生
            student = self._select_student(student_id)
            if not student:
                print()
                continue

            # 輸入分數
            score_input = input(f"分數 [{student.name}]: ").strip()
            if not score_input:
                print("✗ 分數不可為空\n")
                continue

            try:
                score = float(score_input)
                if score < 0 or score > exam.max_score:
                    print(f"✗ 分數必須在 0 到 {exam.max_score:g} 之間\n")
                    continue
            except ValueError:
                print("✗ 無效的分數\n")
                continue

            # 輸入備註
            note = input("備註 (可略過): ").strip() or None

            # 記錄分數
            try:
                self.grade_service.record_exam_score(
                    exam_id=exam.id,
                    student_id=student.id,
                    score=score,
                    recorded_by=self.current_user_id,
                    note=note
                )
                print(f"✓ {student.name} 的考試成績已記錄: {score}/{exam.max_score:g}\n")
                self.audit_service.log(
                    self.current_user_id, "INSERT", "exam_scores", exam.id,
                    note=f"{student.name} {exam.name} {score}/{exam.max_score:g}",
                )
            except Exception as e:
                print(f"✗ 記錄失敗: {e}\n")

    def _create_exam(self, exam_type: str):
        """建立考試"""
        exam_name = "期中考" if exam_type == "midterm" else "期末考"
        print(f"\n建立{exam_name}")

        name = input(f"考試名稱 (預設 {exam_name}): ").strip() or exam_name

        default_max_score = self.grade_service.get_default_exam_max_score(
            self.current_class_id,
            exam_type
        )
        max_score_input = input(f"滿分 (預設 {default_max_score:g}): ").strip()
        try:
            max_score = float(max_score_input) if max_score_input else default_max_score
        except ValueError:
            print("無效的滿分")
            return

        if max_score <= 0:
            print("滿分必須大於 0")
            return

        exam_date_input = input("考試日期 (YYYY-MM-DD, 可略過): ").strip()
        exam_date = None
        if exam_date_input:
            try:
                exam_date = date.fromisoformat(exam_date_input)
            except ValueError:
                print("無效的日期格式")
                return

        description = input("說明 (可略過): ").strip() or None

        try:
            exam = self.grade_service.create_exam(
                class_id=self.current_class_id,
                name=name,
                exam_type=exam_type,
                max_score=max_score,
                exam_date=exam_date,
                description=description
            )
            print(f"✓ {exam.name} 建立成功")
            self.audit_service.log(
                self.current_user_id, "INSERT", "exams", exam.id,
                note=f"建立考試「{exam.name}」({exam.exam_type}, 滿分 {exam.max_score:g})",
            )
        except Exception as e:
            print(f"✗ 建立失敗: {e}")

    def _query_student_grade(self):
        """查詢學生成績"""
        print("\n" + "="*50)
        print("查詢學生成績")
        print("="*50)

        student_id = input("\n學號: ").strip()
        if not student_id:
            return

        # 搜尋並選擇學生
        student = self._select_student(student_id)
        if not student:
            return

        print(f"\n學生: {student.name} ({student.student_id})")
        print(f"系所: {student.department}")
        print("\n" + "-"*50)

        # 課堂互動
        interaction_score = self.grade_service.get_student_interaction_score(
            self.current_class_id,
            student.id
        )
        print(f"課堂互動: {interaction_score:.1f}")

        # 學習單平均
        worksheet_avg = self.grade_service.get_student_assignment_average(
            self.current_class_id,
            student.id,
            category="worksheet"
        )
        if worksheet_avg is not None:
            print(f"學習單平均: {worksheet_avg:.2f}")
        else:
            print("學習單平均: 尚無資料")

        # 作業平均
        assignment_avg = self.grade_service.get_student_assignment_average(
            self.current_class_id,
            student.id,
            category="assignment"
        )
        if assignment_avg is not None:
            print(f"作業平均: {assignment_avg:.2f}")
        else:
            print("作業平均: 尚無資料")

        # 期中考
        midterm = self.grade_service.get_student_exam_result(
            self.current_class_id,
            student.id,
            "midterm"
        )
        if midterm:
            print(f"期中考: {midterm.score}/{midterm.max_score:g}")
        else:
            print("期中考: 尚無資料")

        # 期末考
        final = self.grade_service.get_student_exam_result(
            self.current_class_id,
            student.id,
            "final"
        )
        if final:
            print(f"期末考: {final.score}/{final.max_score:g}")
        else:
            print("期末考: 尚無資料")

        # AI Workshop
        workshop = self.grade_service.get_student_exam_result(
            self.current_class_id,
            student.id,
            "workshop"
        )
        if workshop:
            print(f"AI Workshop: {workshop.score}/{workshop.max_score:g}")
        else:
            print("AI Workshop: 尚無資料")

        print("-"*50)

    def _set_weights(self):
        """設定權重"""
        print("\n" + "="*50)
        print("設定成績權重")
        print("="*50)

        # 取得目前權重
        weights = self.grade_service.get_class_weights(self.current_class_id)

        categories = {
            'interaction': '課堂互動',
            'worksheet': '學習單',
            'assignment': '作業',
            'midterm': '期中考',
            'final': '期末考',
            'workshop': 'AI Workshop'
        }

        print("\n目前權重:")
        total = 0.0
        for cat, name in categories.items():
            weight = weights.get(cat, 0.0)
            print(f"{name}: {weight}%")
            total += weight
        print(f"總計: {total}%")

        print("\n輸入新權重（按 Enter 跳過該項）")

        new_weights = {}
        for cat, name in categories.items():
            current = weights.get(cat, 0.0)
            weight_input = input(f"{name} (目前 {current}%): ").strip()
            if weight_input:
                try:
                    new_weights[cat] = float(weight_input)
                except ValueError:
                    print(f"✗ 無效的權重值: {weight_input}")
                    return

        if not new_weights:
            print("未修改任何權重")
            return

        # 檢查總和
        test_weights = weights.copy()
        test_weights.update(new_weights)
        total = sum(test_weights.values())

        if abs(total - 100.0) > 0.01:
            print(f"\n⚠ 警告: 權重總和為 {total}%，不等於 100%")
            confirm = input("是否繼續？(y/n): ").strip().lower()
            if confirm != "y":
                return

        # 儲存權重
        try:
            for cat, weight in new_weights.items():
                gw = self.grade_service.set_grade_weight(
                    class_id=self.current_class_id,
                    category=cat,
                    weight=weight
                )
                self.audit_service.log(
                    self.current_user_id, "UPDATE", "grade_weights", gw.id,
                    note=f"調整「{cat}」權重 {weights.get(cat, 0.0):g} → {weight:g}",
                    old_value={"category": cat, "weight": weights.get(cat)},
                    new_value={"category": cat, "weight": weight},
                )
            print("\n✓ 權重設定完成")
        except Exception as e:
            print(f"\n✗ 設定失敗: {e}")

    def _view_interactions_by_week(self):
        """查看加分記錄（按週）"""
        print("\n" + "="*50)
        print("查看加分記錄")
        print("="*50)

        # 取得每週摘要
        week_summary = self.grade_service.get_week_summary(self.current_class_id)

        if not week_summary:
            print("\n尚無加分記錄")
            return

        # 取得目前週次
        current_week = self.grade_service.get_current_week(self.current_class_id)

        print()
        for week, count in sorted(week_summary.items()):
            current_marker = " ← 本週" if week == current_week else ""
            print(f"第 {week:2d} 週: {count} 筆{current_marker}")

        # 選擇週次
        choice = input("\n請選擇週次 (0 返回): ").strip()

        if choice == "0":
            return

        try:
            week_number = int(choice)
            if week_number not in week_summary:
                print(f"第 {week_number} 週沒有記錄")
                return

            self._show_week_interactions(week_number)
        except ValueError:
            print("無效的輸入")

    def _show_week_interactions(self, week_number: int):
        """顯示指定週次的加分記錄，可輸入編號刪除誤登的記錄"""
        while True:
            print(f"\n{'='*70}")
            print(f"第 {week_number} 週 加分記錄")
            print("="*70)

            interactions = self.grade_service.get_interactions_by_week(
                self.current_class_id,
                week_number
            )

            if not interactions:
                print("無記錄")
                input("\n按 Enter 繼續...")
                return

            # 列印表頭
            print(f"{'編號':<6} {'學號':<12} {'姓名':<10} {'分數':<8} {'備註':<20} {'日期':<12}")
            print("-" * 70)

            total_score = 0.0
            for index, (student, interaction) in enumerate(interactions, start=1):
                note = interaction.note or ""
                date_str = interaction.date.isoformat()
                print(f"{index:<6} {student.student_id:<12} {student.name:<10} {interaction.score:+6.1f}   {note:<20} {date_str:<12}")
                total_score += interaction.score

            print("-" * 70)
            print(f"總計: {len(interactions)} 筆，共 {total_score:+.1f} 分")

            choice = input("\n輸入編號刪除該筆記錄（按 Enter 返回）: ").strip()
            if not choice:
                return

            try:
                index = int(choice)
            except ValueError:
                print("✗ 無效的編號")
                continue

            if not 1 <= index <= len(interactions):
                print("✗ 無效的編號")
                continue

            student, interaction = interactions[index - 1]
            confirm = input(
                f"確定刪除 {student.name} {interaction.score:+.1f} 分"
                f"（{interaction.date.isoformat()}）？(y/N): "
            ).strip().lower()
            if confirm != "y":
                continue

            try:
                if self.grade_service.delete_daily_interaction(interaction.id):
                    print(f"✓ 已刪除 {student.name} {interaction.score:+.1f} 分")
                    self.audit_service.log(
                        self.current_user_id, "DELETE", "daily_interactions", interaction.id,
                        note=f"{student.name} {interaction.score:+.1f}",
                        old_value={
                            "student_id": interaction.student_id,
                            "date": interaction.date.isoformat(),
                            "score": interaction.score,
                            "note": interaction.note,
                        },
                    )
                else:
                    print("✗ 找不到該筆記錄")
            except Exception as e:
                print(f"✗ 刪除失敗: {e}")

    def _semester_settings(self):
        """學期設定"""
        print("\n" + "="*50)
        print("學期設定")
        print("="*50)

        # 顯示目前設定
        class_info = self.class_service.get_class(self.current_class_id)

        if not class_info:
            print("無法取得班級資訊")
            return

        print("\n目前設定:")
        if class_info.semester_start_date:
            print(f"  學期開始日期: {class_info.semester_start_date}")
            current_week = self.grade_service.get_current_week(self.current_class_id)
            if current_week:
                print(f"  目前週次: 第 {current_week} 週")
            else:
                print(f"  目前週次: 學期已結束或尚未開始")
        else:
            print("  學期開始日期: 尚未設定")

        print(f"  總週數: {class_info.total_weeks} 週")
        print(f"  期中考滿分: {class_info.midterm_max_score:g}")
        print(f"  期末考滿分: {class_info.final_max_score:g}")
        lock_status = "🔒 已鎖定" if class_info.is_locked else "🔓 未鎖定"
        print(f"  學期狀態: {lock_status}")

        # 顯示 Excel 匯出路徑設定
        setting_row = self.db.fetchone(
            "SELECT value FROM settings WHERE key = 'excel_export_path'"
        )
        excel_export_path = setting_row["value"] if setting_row and setting_row["value"] else "（尚未設定，使用專案目錄）"
        print(f"  Excel 匯出路徑: {excel_export_path}")

        print("\n1. 設定學期開始日期")
        print("2. 設定總週數 (16/18)")
        print("3. 設定期中考滿分")
        print("4. 設定期末考滿分")
        print("5. 設定 Excel 匯出路徑")
        print("6. 結算學期（鎖定成績）")
        print("7. 解除學期結算")
        print("0. 返回")

        choice = input("\n請選擇: ").strip()

        if choice == "0":
            return
        elif choice == "1":
            self._set_semester_start_date()
        elif choice == "2":
            self._set_total_weeks()
        elif choice == "3":
            self._set_exam_max_score("midterm")
        elif choice == "4":
            self._set_exam_max_score("final")
        elif choice == "5":
            self._set_excel_export_path()
        elif choice == "6":
            self._lock_semester()
        elif choice == "7":
            self._unlock_semester()
        else:
            print("無效的選擇")

    def _lock_semester(self):
        """結算並鎖定學期成績。"""
        cls = self.class_service.get_class(self.current_class_id)
        if cls and cls.is_locked:
            print("⚠ 學期已處於鎖定狀態")
            return

        print("\n⚠ 結算學期後，所有成績寫入將被擋下。")
        confirm = input("確定要結算學期？(y/n): ").strip().lower()
        if confirm != "y":
            print("已取消")
            return

        try:
            self.class_service.lock_semester(self.current_class_id, self.current_user_id)
            print("✓ 學期已結算鎖定")
            self.audit_service.log(
                self.current_user_id, "UPDATE", "classes", self.current_class_id,
                note="學期結算鎖定",
            )
        except Exception as e:
            print(f"✗ 操作失敗: {e}")

    def _unlock_semester(self):
        """解除學期鎖定。"""
        cls = self.class_service.get_class(self.current_class_id)
        if cls and not cls.is_locked:
            print("⚠ 學期目前未鎖定")
            return

        print("\n⚠ 解除鎖定後，成績將可再次修改。")
        confirm = input("確定要解除學期結算？(y/n): ").strip().lower()
        if confirm != "y":
            print("已取消")
            return

        try:
            self.class_service.unlock_semester(self.current_class_id)
            print("✓ 學期結算已解除")
            self.audit_service.log(
                self.current_user_id, "UPDATE", "classes", self.current_class_id,
                note="解除學期結算鎖定",
            )
        except Exception as e:
            print(f"✗ 操作失敗: {e}")

    def _set_semester_start_date(self):
        """設定學期開始日期"""
        date_input = input("\n學期開始日期 (YYYY-MM-DD): ").strip()

        if not date_input:
            print("取消設定")
            return

        try:
            start_date = date.fromisoformat(date_input)
            self.class_service.update_semester_config(
                class_id=self.current_class_id,
                semester_start_date=start_date
            )
            print(f"✓ 學期開始日期已設定為: {start_date}")
            self.audit_service.log(
                self.current_user_id, "UPDATE", "classes", self.current_class_id,
                note=f"學期開始日期設定為 {start_date}",
            )
        except ValueError:
            print("✗ 無效的日期格式")
        except Exception as e:
            print(f"✗ 設定失敗: {e}")

    def _set_total_weeks(self):
        """設定總週數"""
        weeks_input = input("\n總週數 (16/18): ").strip()

        if not weeks_input:
            print("取消設定")
            return

        try:
            total_weeks = int(weeks_input)
            self.class_service.update_semester_config(
                class_id=self.current_class_id,
                total_weeks=total_weeks
            )
            print(f"✓ 總週數已設定為: {total_weeks} 週")
            self.audit_service.log(
                self.current_user_id, "UPDATE", "classes", self.current_class_id,
                note=f"總週數設定為 {total_weeks}",
            )
        except ValueError as e:
            print(f"✗ 設定失敗: {e}")
        except Exception as e:
            print(f"✗ 設定失敗: {e}")

    def _set_exam_max_score(self, exam_type: str):
        """設定期中考/期末考滿分。"""
        exam_name = "期中考" if exam_type == "midterm" else "期末考"
        class_info = self.class_service.get_class(self.current_class_id)
        if not class_info:
            print("無法取得班級資訊")
            return

        current_max_score = (
            class_info.midterm_max_score
            if exam_type == "midterm"
            else class_info.final_max_score
        )
        score_input = input(f"\n{exam_name}滿分 (目前 {current_max_score:g}): ").strip()

        if not score_input:
            print("取消設定")
            return

        try:
            max_score = float(score_input)
            if exam_type == "midterm":
                updated = self.class_service.update_semester_config(
                    class_id=self.current_class_id,
                    midterm_max_score=max_score
                )
                saved_score = updated.midterm_max_score
            else:
                updated = self.class_service.update_semester_config(
                    class_id=self.current_class_id,
                    final_max_score=max_score
                )
                saved_score = updated.final_max_score
            print(f"✓ {exam_name}滿分已設定為: {saved_score:g}")
            self.audit_service.log(
                self.current_user_id, "UPDATE", "classes", self.current_class_id,
                note=f"{exam_name}滿分設定為 {saved_score:g}",
            )
        except ValueError as e:
            print(f"✗ 設定失敗: {e}")
        except Exception as e:
            print(f"✗ 設定失敗: {e}")

    def _set_excel_export_path(self):
        """設定 Excel 匯出路徑"""
        print("\n設定 Excel 匯出路徑")
        print("提示: 可使用 ~ 代表家目錄")
        print("範例: ~/Library/CloudStorage/Dropbox/成績/grades.xlsx")

        # 取得目前設定
        setting_row = self.db.fetchone(
            "SELECT value FROM settings WHERE key = 'excel_export_path'"
        )
        current_path = setting_row["value"] if setting_row and setting_row["value"] else ""

        if current_path:
            print(f"目前路徑: {current_path}")

        path_input = input("\n請輸入路徑 (留空取消): ").strip()

        if not path_input:
            print("取消設定")
            return

        # 驗證路徑
        excel_path = self._validate_excel_path(path_input)
        if not excel_path:
            return

        try:
            # 用 upsert 避免 legacy / 異常資料庫缺少設定列時 UPDATE 0 rows
            self.db.execute(
                """
                INSERT INTO settings (key, value, description, updated_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    description = excluded.description,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (
                    "excel_export_path",
                    str(excel_path),
                    "自訂 Excel 匯出路徑",
                )
            )

            saved_row = self.db.fetchone(
                "SELECT value FROM settings WHERE key = 'excel_export_path'"
            )
            saved_path = saved_row["value"] if saved_row else ""

            if saved_path != str(excel_path):
                print("✗ Excel 匯出路徑寫入失敗")
                return

            print(f"✓ Excel 匯出路徑已設定為: {saved_path}")
        except Exception as e:
            print(f"✗ 設定失敗: {e}")

    def _sync_grades_to_excel(self):
        """同步成績到 Excel"""
        print("\n" + "="*50)
        print("同步成績到 Excel")
        print("="*50)

        print("\n1. 建立新的成績檔（多工作表）")
        print("2. 寫回既有學校範本（依學號比對，自動備份）")
        print("0. 返回主選單")

        mode = input("\n請選擇模式: ").strip()

        if mode == "1":
            self._create_new_grade_excel()
        elif mode == "2":
            self._export_to_school_template()
        elif mode == "0":
            return
        else:
            print("✗ 無效的選項")

    def _create_new_grade_excel(self):
        """建立新的成績 Excel 檔案（多工作表自訂格式）"""
        # 取得設定的 Excel 匯出路徑
        setting_row = self.db.fetchone(
            "SELECT value FROM settings WHERE key = 'excel_export_path'"
        )
        default_path = setting_row["value"] if setting_row and setting_row["value"] else ""

        # 如果沒有設定,使用預設路徑
        if not default_path:
            default_path = str(Path.cwd() / "grades_export.xlsx")
            print(f"\n提示: 尚未設定匯出路徑，將使用預設路徑")
            print(f"（可至「9. 學期設定 > 5. 設定 Excel 匯出路徑」設定）")

        # 讓使用者確認或修改路徑
        excel_path_str = input(
            f"\nExcel 檔案路徑 [預設: {default_path}]: "
        ).strip()

        if not excel_path_str:
            excel_path_str = default_path

        # 驗證路徑安全性
        excel_path = self._validate_excel_path(excel_path_str)
        if not excel_path:
            return

        # 顯示確認提示
        print(f"\n即將建立新的成績 Excel 檔案:")
        print(f"  路徑: {excel_path}")
        if excel_path.exists():
            print(f"  ⚠ 檔案已存在，將會被覆寫")

        confirm = input("\n確定繼續？(y/n): ").strip().lower()

        if confirm not in ["y", "yes"]:
            print("已取消")
            return

        try:
            # 執行匯出
            print("\n匯出中...")
            result = self.excel_service.create_grade_excel(
                class_id=self.current_class_id,
                excel_path=excel_path
            )

            # 顯示結果
            print("\n" + "="*50)
            print("匯出完成！")
            print("="*50)
            print(f"✓ 成功匯出: {result['exported_count']} 名學生")
            print(f"✓ 日期欄位: {result['dates_count']} 個")
            print(f"✓ 作業欄位: {result['assignments_count']} 個")
            print(f"✓ 檔案位置: {result['excel_path']}")
            print("="*50)

        except Exception as e:
            print(f"\n✗ 匯出失敗: {e}")
            import traceback
            traceback.print_exc()

    def _export_to_school_template(self):
        """寫回既有學校成績範本（依學號比對，寫入 V/W/X/Y 欄）"""
        excel_path_str = input("\n學校範本 Excel 檔案路徑: ").strip()

        if not excel_path_str:
            print("已取消")
            return

        excel_path = self._validate_excel_path(excel_path_str)
        if not excel_path:
            return

        if not excel_path.exists():
            print(f"✗ 找不到檔案: {excel_path}")
            print("  範本模式會寫回既有的學校成績檔，請先確認檔案路徑是否正確")
            return

        print(f"\n即將寫回學校範本:")
        print(f"  路徑: {excel_path}")
        print(f"  寫入欄位: V(平時) / W(期中) / X(期末) / Y(總分)")
        print(f"  寫入前會自動備份原檔")

        confirm = input("\n確定繼續？(y/n): ").strip().lower()

        if confirm not in ["y", "yes"]:
            print("已取消")
            return

        try:
            print("\n匯出中...")
            result = self.excel_service.export_to_excel(
                excel_path=excel_path,
                class_id=self.current_class_id
            )

            print("\n" + "="*50)
            print("匯出完成！")
            print("="*50)
            print(f"✓ 成功寫回: {result['exported_count']} 名學生")
            print(f"⚠ 跳過（範本中無對應學號）: {result['skipped_count']} 名")
            print(f"✓ 原檔備份: {result['backup_path']}")
            print("="*50)

        except Exception as e:
            print(f"\n✗ 匯出失敗: {e}")
            import traceback
            traceback.print_exc()

    def _validate_excel_path(self, path_str: str) -> Optional[Path]:
        """驗證 Excel 檔案路徑的安全性"""
        try:
            excel_path = Path(path_str).expanduser().resolve()

            # 檢查檔案副檔名（openpyxl 只能正確寫出 .xlsx）
            if excel_path.suffix.lower() != '.xlsx':
                print("✗ 只支援 .xlsx 檔案")
                return None

            return excel_path
        except (ValueError, RuntimeError) as e:
            print(f"✗ 無效的檔案路徑: {e}")
            return None

    def _group_mode(self):
        """Season AI Workflow 分組模式"""
        print("\n" + "="*50)
        print("Season AI Workflow 分組")
        print("="*50)

        while True:
            print("\n1. 執行自動分組")
            print("2. 查看分組結果")
            print("3. 匯出到 Excel")
            print("4. 清除分組")
            print("0. 返回主選單")

            choice = input("\n請選擇: ").strip()

            if choice == "0":
                break
            elif choice == "1":
                self._execute_grouping()
            elif choice == "2":
                self._view_groups()
            elif choice == "3":
                self._export_groups_to_excel()
            elif choice == "4":
                self._clear_groups()
            else:
                print("無效的選擇")

    def _execute_grouping(self):
        """執行自動分組"""
        print("\n" + "="*50)
        print("執行 Season AI Workflow 自動分組")
        print("="*50)

        # 檢查是否已有分組
        if self.group_service.has_groups(self.current_class_id):
            print("\n⚠ 警告: 已存在分組資料")
            confirm = input("是否清除現有分組並重新分組？(y/n): ").strip().lower()
            if confirm != "y":
                print("已取消")
                return

        try:
            print("\n分組中...")
            groups = self.group_service.create_season_ai_workflow_groups(
                self.current_class_id
            )

            print("\n" + "="*50)
            print("分組完成！")
            print("="*50)
            print(f"✓ 成功建立 {len(groups)} 個組別")

            # 顯示每組人數
            for group in groups:
                members = self.group_service.get_group_members(group.id)
                adjusted_count = sum(1 for _, m in members if m.is_adjusted)
                adjusted_info = f"（含 {adjusted_count} 人手動調整）" if adjusted_count > 0 else ""
                print(f"  {group.name}: {len(members)} 人 {adjusted_info}")

            print("="*50)
        except ValueError as e:
            print(f"\n✗ 分組失敗: {e}")
        except Exception as e:
            print(f"\n✗ 系統錯誤: {e}")
            import traceback
            traceback.print_exc()

    def _view_groups(self):
        """查看分組結果"""
        print("\n" + "="*50)
        print("分組結果")
        print("="*50)

        groups = self.group_service.get_groups(self.current_class_id)

        if not groups:
            print("\n尚未建立分組")
            print("提示: 請先執行「1. 執行自動分組」")
            return

        # 顯示所有分組
        for group in groups:
            members = self.group_service.get_group_members(group.id)
            print(f"\n【{group.name}】共 {len(members)} 人")
            print("-" * 50)

            for student, member in members:
                adjusted_mark = " *" if member.is_adjusted else ""
                print(f"  {student.student_id} | {student.name:6} | {student.department}{adjusted_mark}")

        print("\n" + "-" * 50)
        print("* 標記表示該學生為手動調整分配")
        print(f"\n總計: {len(groups)} 組")

        input("\n按 Enter 繼續...")

    def _export_groups_to_excel(self):
        """匯出分組到 Excel"""
        print("\n" + "="*50)
        print("匯出分組到 Excel")
        print("="*50)

        # 檢查是否有分組
        if not self.group_service.has_groups(self.current_class_id):
            print("\n尚未建立分組")
            print("提示: 請先執行「1. 執行自動分組」")
            return

        # 設定匯出路徑
        default_path = Path.cwd() / "groups_export.xlsx"
        excel_path_str = input(
            f"\nExcel 檔案路徑 [預設: {default_path}]: "
        ).strip()

        if not excel_path_str:
            excel_path_str = str(default_path)

        # 驗證路徑
        excel_path = self._validate_excel_path(excel_path_str)
        if not excel_path:
            return

        # 顯示確認提示
        print(f"\n即將匯出分組到 Excel:")
        print(f"  路徑: {excel_path}")
        if excel_path.exists():
            print(f"  ⚠ 檔案已存在，將會被覆寫")

        confirm = input("\n確定繼續？(y/n): ").strip().lower()

        if confirm not in ["y", "yes"]:
            print("已取消")
            return

        try:
            print("\n匯出中...")
            result = self.group_service.export_to_excel(
                class_id=self.current_class_id,
                excel_path=excel_path
            )

            # 顯示結果
            print("\n" + "="*50)
            print("匯出完成！")
            print("="*50)
            print(f"✓ 成功匯出: {result['exported_count']} 個組別")
            print(f"✓ 總學生數: {result['total_students']} 人")
            print(f"✓ 檔案位置: {result['excel_path']}")
            print("="*50)

        except ValueError as e:
            print(f"\n✗ 匯出失敗: {e}")
        except Exception as e:
            print(f"\n✗ 系統錯誤: {e}")
            import traceback
            traceback.print_exc()

    def _clear_groups(self):
        """清除分組"""
        print("\n" + "="*50)
        print("清除分組")
        print("="*50)

        if not self.group_service.has_groups(self.current_class_id):
            print("\n目前沒有分組資料")
            return

        print("\n⚠ 警告: 此操作將刪除所有分組資料")
        confirm = input("確定要清除所有分組？(y/n): ").strip().lower()

        if confirm != "y":
            print("已取消")
            return

        try:
            count = self.group_service.clear_groups(self.current_class_id)
            print(f"\n✓ 已清除 {count} 個分組")
            self.audit_service.log(
                self.current_user_id, "DELETE", "groups", self.current_class_id,
                note=f"清除 {count} 個分組",
            )
        except Exception as e:
            print(f"\n✗ 清除失敗: {e}")

    # ──────────────────────────────────────────
    # 11. 班級統計
    # ──────────────────────────────────────────

    def _class_statistics(self):
        """顯示班級統計資訊（人數、平均、排名、及格率等）。"""
        import math

        print("\n" + "="*50)
        print("班級統計")
        print("="*50)

        cls = self.class_service.get_class(self.current_class_id)
        if not cls:
            print("✗ 找不到班級資料")
            return

        # 取得所有學生成績
        students = self.student_service.get_class_students(self.current_class_id)
        weights = self.grade_service.get_class_weights(self.current_class_id) or {
            "interaction": 10.0, "worksheet": 0.0, "assignment": 30.0,
            "midterm": 30.0, "final": 30.0, "workshop": 0.0
        }

        scores = []
        for student in students:
            summary = self.grade_service.get_student_grade_summary(self.current_class_id, student.id)
            if summary:
                summary_with_total = summary.with_total(weights)
                if summary_with_total.total_score is not None:
                    scores.append((student, summary_with_total.total_score))

        total_students = len(students)
        scored_students = len(scores)

        print(f"\n班級: {cls.name} ({cls.year}學年 第{cls.semester}學期)")
        print(f"總人數: {total_students} 人  有成績: {scored_students} 人")

        if not scores:
            print("（尚無成績資料）")
            return

        vals = [s for _, s in scores]
        avg = sum(vals) / len(vals)
        sorted_vals = sorted(vals)
        n = len(sorted_vals)
        median = (sorted_vals[n // 2 - 1] + sorted_vals[n // 2]) / 2 if n % 2 == 0 else sorted_vals[n // 2]
        std = math.sqrt(sum((v - avg) ** 2 for v in vals) / n)
        pass_rate = sum(1 for v in vals if v >= 60) / n * 100
        excellent_rate = sum(1 for v in vals if v >= 80) / n * 100

        print(f"\n平均: {avg:.2f}  中位數: {median:.2f}  標準差: {std:.2f}")
        print(f"最高: {max(vals):.2f}  最低: {min(vals):.2f}")
        print(f"及格率 (≥60): {pass_rate:.1f}%  優等率 (≥80): {excellent_rate:.1f}%")

        # 分佈統計
        bins = [("90+", 90, 101), ("80-89", 80, 90), ("70-79", 70, 80), ("60-69", 60, 70), ("<60", 0, 60)]
        print("\n分數分佈:")
        for label, lo, hi in bins:
            count = sum(1 for v in vals if lo <= v < hi)
            bar = "█" * count
            print(f"  {label:6s}: {bar} ({count}人)")

        # 排名表（前 10 名）
        print("\n排名（前 10 名）:")
        ranked = sorted(scores, key=lambda x: x[1], reverse=True)
        for rank, (student, score) in enumerate(ranked[:10], 1):
            print(f"  第{rank:2d}名  {student.student_id}  {student.name:<10s}  {score:.2f}")

        input("\n按 Enter 返回...")

    # ──────────────────────────────────────────
    # 12. 稽核日誌查詢
    # ──────────────────────────────────────────

    def _audit_log_query(self):
        """查詢稽核日誌。"""
        print("\n" + "="*50)
        print("稽核日誌查詢")
        print("="*50)
        print("1. 查看最近 50 筆")
        print("2. 依操作類型篩選")
        print("0. 返回")

        choice = input("請選擇: ").strip()

        if choice == "0":
            return

        action_filter = None
        if choice == "2":
            print("操作類型: INSERT / UPDATE / DELETE")
            action_filter = input("輸入類型（留空顯示全部）: ").strip().upper() or None

        sql = """
            SELECT al.id, al.table_name, al.record_id, al.action,
                   al.changed_by, al.changed_at, al.note
            FROM audit_log al
            WHERE al.table_name IN (
                SELECT name FROM sqlite_master WHERE type='table'
            )
        """
        params: list = []

        if action_filter:
            sql += " AND al.action = ?"
            params.append(action_filter)

        sql += " ORDER BY al.changed_at DESC LIMIT 50"

        rows = self.db.fetchall(sql, tuple(params) if params else None)

        if not rows:
            print("（無日誌記錄）")
            input("\n按 Enter 返回...")
            return

        print(f"\n{'ID':>5}  {'時間':<20}  {'資料表':<20}  {'操作':<8}  備註")
        print("-" * 70)
        for row in rows:
            print(
                f"{row['id']:>5}  {row['changed_at']:<20}  {row['table_name']:<20}  "
                f"{row['action']:<8}  {row['note'] or ''}"
            )

        input("\n按 Enter 返回...")


    # ──────────────────────────────────────────
    # 13. 成績通知信
    # ──────────────────────────────────────────

    def _email_mode(self):
        """成績通知信子選單"""
        while True:
            print("\n" + "="*50)
            print("成績通知信")
            print("="*50)
            print("1. 設定郵件參數")
            print("2. 產生信件預覽")
            print("3. 寄測試信到指定信箱")
            print("4. 正式寄送給全班")
            print("5. 查看寄送記錄")
            print("0. 返回主選單")

            choice = input("\n請選擇: ").strip()

            if choice == "0":
                break
            elif choice == "1":
                self._email_settings()
            elif choice == "2":
                self._email_preview()
            elif choice == "3":
                self._email_send_test()
            elif choice == "4":
                self._email_send_all()
            elif choice == "5":
                self._email_view_log()
            else:
                print("無效的選擇")

    def _email_settings(self):
        """設定郵件參數（逐項顯示目前值，留空保留）"""
        from .services.email_service import SETTING_DESCRIPTIONS

        print("\n=== 郵件參數設定 ===")
        print("（顯示目前值，直接按 Enter 保留不變）\n")

        settings = self.email_service.get_settings()
        items = [
            ("email_smtp_host", "SMTP 伺服器"),
            ("email_smtp_port", "SMTP 連接埠"),
            ("email_smtp_user", "寄件帳號（完整 email）"),
            ("email_domain", "學生信箱網域"),
            ("email_prefix", "學生信箱學號前綴"),
            ("email_reply_deadline", "回信截止日期（如 2026-06-21）"),
        ]

        changed = 0
        for key, label in items:
            current = settings[key] or "（未設定）"
            new_value = input(f"{label} [{current}]: ").strip()
            if not new_value:
                continue
            try:
                self.email_service.set_setting(key, new_value)
                changed += 1
            except ValueError as e:
                print(f"✗ {e}")

        if changed:
            print(f"\n✓ 已更新 {changed} 項設定")
            sample = self.email_service.student_email("113213001")
            print(f"  學生信箱範例: {sample}")
        else:
            print("\n未修改任何設定")

    def _email_preview(self):
        """產生信件預覽檔"""
        preview_dir = Path.cwd() / "output" / "email_previews"
        try:
            preview_dir, count = self.email_service.write_previews(
                self.current_class_id, preview_dir
            )
            print(f"\n✓ 已產生 {count} 封信件預覽：{preview_dir}")
            print("  確認內容無誤後，可用「3. 寄測試信」或「4. 正式寄送」")
        except Exception as e:
            print(f"\n✗ 產生預覽失敗: {e}")

    def _email_send_test(self):
        """寄測試信到指定信箱"""
        recipient = input("\n測試信收件信箱: ").strip()
        if not recipient or "@" not in recipient:
            print("✗ 請輸入有效的信箱")
            return

        limit_input = input("封數（預設 3，輸入 0 表示全部）: ").strip()
        try:
            limit = int(limit_input) if limit_input else 3
        except ValueError:
            print("✗ 無效的封數")
            return
        if limit == 0:
            limit = None  # 全部

        try:
            sender, password = EmailService.get_smtp_credentials(
                self.email_service.get_settings()["email_smtp_user"]
            )
            print(f"\n測試模式：信件全部寄到 {recipient}\n")
            result = self.email_service.send_emails(
                self.current_class_id, sender, password,
                override_recipient=recipient,
                limit=limit,
            )
            print(f"\n寄送完成：成功 {result['success']} 封、失敗 {result['fail']} 封")
        except Exception as e:
            print(f"\n✗ 寄送失敗: {e}")

    def _email_send_all(self):
        """正式寄送給全班學生（依版本：最新版本已寄完則開新版本，否則補寄該版本）"""
        legacy_csv = Path.cwd() / "output" / "sent_log.csv"

        try:
            _, reports = self.email_service.collect_grade_report(self.current_class_id)
            total = len(reports)
            version, is_new = self.email_service.resolve_send_version(
                self.current_class_id, total
            )
            already_sent = self.email_service.load_sent_ids(
                self.current_class_id, version, legacy_csv
            )
            to_send = [
                r for r in reports
                if r["student"].student_id not in already_sent
            ]
        except Exception as e:
            print(f"\n✗ 整理成績資料失敗: {e}")
            return

        print(f"\n班級學生共 {total} 人")
        if is_new:
            print(f"即將寄送【新版本 V{version}】成績通知信給全班 {len(to_send)} 人。")
        else:
            print(f"目前版本 V{version} 尚未寄送完成，本次【補寄 V{version}】{len(to_send)} 人。")
            if total - len(to_send):
                print(f"（V{version} 已成功寄送 {total - len(to_send)} 人，自動跳過）")

        if not to_send:
            print("沒有需要寄送的學生")
            return

        confirm = input(f"確定寄送 V{version}？請輸入 yes: ").strip().lower()
        if confirm != "yes":
            print("已取消，未寄送任何信件")
            return

        try:
            sender, password = EmailService.get_smtp_credentials(
                self.email_service.get_settings()["email_smtp_user"]
            )
            print()
            result = self.email_service.send_emails(
                self.current_class_id, sender, password,
                version=version,
                skip_already_sent=True,
                legacy_csv=legacy_csv,
            )
            print(
                f"\nV{version} 寄送完成：成功 {result['success']} 封、"
                f"失敗 {result['fail']} 封、跳過 {result['skipped']} 人"
            )
            if result["fail"]:
                print(f"失敗名單見「5. 查看寄送記錄」，重新執行會自動補寄 V{version}")

            self.audit_service.log(
                self.current_user_id, "INSERT", "email_log", self.current_class_id,
                note=(
                    f"寄送成績通知信 V{version}：成功 {result['success']} / "
                    f"失敗 {result['fail']} / 跳過 {result['skipped']}"
                ),
                new_value={**result, "version": version},
            )
        except Exception as e:
            print(f"\n✗ 寄送失敗: {e}")

    def _email_view_log(self):
        """查看寄送記錄"""
        log = self.email_service.get_send_log(self.current_class_id, limit=50)

        if not log:
            print("\n（尚無寄送記錄）")
            return

        print(f"\n{'時間':<20}  {'版本':<5}  {'學號':<11}  {'狀態':<6}  信箱 / 錯誤")
        print("-" * 76)
        for entry in log:
            status_mark = "✓ 成功" if entry["status"] == "sent" else "✗ 失敗"
            extra = entry["detail"] if entry["status"] == "failed" else entry["email"]
            print(
                f"{entry['created_at']:<20}  {'V' + str(entry['version']):<5}  "
                f"{entry['student_id']:<11}  {status_mark:<6}  {extra}"
            )

        input("\n按 Enter 返回...")


def main():
    """主程式進入點"""
    try:
        system = ConsoleGradeSystem()
        system.run()
    except KeyboardInterrupt:
        print("\n\n程式已中斷")
    except Exception as e:
        print(f"\n✗ 發生錯誤: {e}")
    finally:
        close_db()


if __name__ == "__main__":
    main()
