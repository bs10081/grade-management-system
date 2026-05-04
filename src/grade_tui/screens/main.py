"""
主畫面
"""
from textual.screen import Screen
from textual.app import ComposeResult
from textual.containers import Container, Vertical, Horizontal
from textual.widgets import Header, Footer, DataTable, Static, Input
from textual.binding import Binding
from textual.events import Key

from ..database.connection import get_db
from ..services.student import StudentService
from ..services.grade import GradeService


class MainScreen(Screen):
    """主畫面"""

    BINDINGS = [
        Binding("f2", "mode_interaction", "[F2] 互動"),
        Binding("f3", "mode_assignment", "[F3] 作業"),
        Binding("f4", "mode_midterm", "[F4] 期中"),
        Binding("f5", "mode_final", "[F5] 期末"),
        Binding("f6", "toggle_mode", "[F6] 切換模式"),
        Binding("ctrl+f", "search", "[Ctrl+F] 搜尋"),
        Binding("f7", "review", "[F7] Review"),
        Binding("f8", "weights", "[F8] 權重"),
        Binding("f9", "settings", "[F9] 設定"),
        Binding("f10", "export", "[F10] 匯出"),
    ]

    def __init__(self):
        """初始化主畫面"""
        super().__init__()
        self.db = get_db()
        self.student_service = StudentService(self.db)
        self.grade_service = GradeService(self.db)
        self.current_class_id = 1  # 預設班級
        self.current_mode = "interaction"  # 預設互動模式
        self.batch_mode = True  # 預設批次模式

    def compose(self) -> ComposeResult:
        """組合畫面元件"""
        yield Header()

        # 狀態顯示列
        yield Static("模式: 課堂互動 | 單筆模式", id="status-bar", classes="status-bar")

        # 快速輸入區（水平排列）
        with Horizontal(id="input-row"):
            yield Static("學號/姓名:", classes="input-label")
            yield Input(placeholder="113213___ 或 王小明", id="input-student-id")
            yield Static("分數:", classes="input-label")
            yield Input(placeholder="+1", id="input-score", value="+1")
            yield Static("備註:", classes="input-label")
            yield Input(placeholder="", id="input-note")

        # 學生表格
        yield DataTable(id="student-table", classes="student-table")

        # 狀態列
        yield Footer()

    def on_mount(self) -> None:
        """畫面載入"""
        self._load_students()
        self._update_status()

    async def on_key(self, event: Key) -> None:
        """處理按鍵事件，確保 Input 獲得焦點時不會被快捷鍵攔截"""
        # 檢查當前焦點是否在 Input widget 上
        focused = self.focused
        if isinstance(focused, Input):
            # 如果 Input 有焦點，且不是特殊控制鍵，則不處理快捷鍵
            # 讓事件自然傳遞給 Input widget
            if event.key not in ["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10",
                                  "f11", "f12", "escape", "tab"]:
                # 防止 Screen 層級的 binding 處理這個按鍵
                event.prevent_default()
                return

    def _load_students(self) -> None:
        """載入學生資料到表格"""
        table = self.query_one("#student-table", DataTable)
        table.clear(columns=True)

        # 設定欄位
        table.add_columns(
            "系所年級",
            "學號",
            "姓名",
            "互動",
            "作業",
            "期中",
            "期末",
            "總分"
        )

        # 載入學生
        students = self.student_service.get_class_students(self.current_class_id)
        weights = self.grade_service.get_class_weights(self.current_class_id)

        for student in students:
            # 取得各項成績
            interaction = self.grade_service.get_student_interaction_score(
                self.current_class_id, student.id
            )
            assignment = self.grade_service.get_student_assignment_average(
                self.current_class_id, student.id
            )

            # 格式化分數
            interaction_str = f"{interaction:.1f}" if interaction > 0 else "--"
            assignment_str = f"{assignment:.1f}" if assignment is not None else "--"

            # 加入資料列
            table.add_row(
                student.department,
                student.student_id,
                student.name,
                interaction_str,
                assignment_str,
                "--",  # 期中（TODO）
                "--",  # 期末（TODO）
                "--",  # 總分（TODO）
                key=str(student.id)
            )

    def _update_status(self) -> None:
        """更新狀態列"""
        mode_text = {
            "interaction": "課堂互動",
            "assignment": "作業",
            "midterm": "期中考",
            "final": "期末考"
        }
        mode_display = mode_text.get(self.current_mode, "未知")
        batch_display = "批次模式" if self.batch_mode else "單筆模式"

        # 更新狀態顯示
        status_bar = self.query_one("#status-bar", Static)
        status_bar.update(f"模式: {mode_display} | {batch_display}")

    def action_mode_interaction(self) -> None:
        """切換到互動模式"""
        self.current_mode = "interaction"
        self.notify("切換到課堂互動模式", title="模式", severity="information")
        self._update_status()

    def action_mode_assignment(self) -> None:
        """切換到作業模式"""
        self.current_mode = "assignment"
        self.notify("切換到作業模式", title="模式", severity="information")
        self._update_status()

    def action_mode_midterm(self) -> None:
        """切換到期中模式"""
        self.current_mode = "midterm"
        self.notify("切換到期中考模式", title="模式", severity="information")
        self._update_status()

    def action_mode_final(self) -> None:
        """切換到期末模式"""
        self.current_mode = "final"
        self.notify("切換到期末考模式", title="模式", severity="information")
        self._update_status()

    def action_toggle_mode(self) -> None:
        """切換批次/單筆模式"""
        self.batch_mode = not self.batch_mode
        mode_text = "批次模式" if self.batch_mode else "單筆模式"
        self.notify(f"切換到{mode_text}", title="模式", severity="information")
        self._update_status()

    def action_search(self) -> None:
        """搜尋學生"""
        input_box = self.query_one("#input-student-id", Input)
        input_box.value = ""  # 清空輸入欄
        input_box.focus()
        self.notify("請輸入學號或姓名搜尋", severity="information")

    def action_review(self) -> None:
        """開啟 Review 面板"""
        self.notify("Review 功能建置中...", title="功能", severity="warning")

    def action_weights(self) -> None:
        """編輯權重設定"""
        self.notify("權重設定功能建置中...", title="功能", severity="warning")

    def action_settings(self) -> None:
        """開啟設定"""
        self.notify("設定功能建置中...", title="功能", severity="warning")

    def action_export(self) -> None:
        """匯出 Excel"""
        self.notify("匯出功能建置中...", title="功能", severity="warning")

    def on_input_changed(self, event: Input.Changed) -> None:
        """處理輸入變更（即時搜尋）"""
        if event.input.id == "input-student-id":
            keyword = event.value.strip()
            if keyword:
                # 即時搜尋並高亮顯示
                self._filter_students(keyword)

    def _filter_students(self, keyword: str) -> None:
        """過濾學生表格"""
        table = self.query_one("#student-table", DataTable)

        # 搜尋符合的學生
        students = self.student_service.search_students(keyword)

        if students:
            # 移動游標到第一個符合的學生
            for student in students:
                try:
                    # 嘗試將游標移到該學生的列
                    table.move_cursor(row=self._get_row_index(student.id))
                    break
                except:
                    pass

    def _get_row_index(self, student_id: int) -> int:
        """取得學生在表格中的列索引"""
        table = self.query_one("#student-table", DataTable)
        for idx, row_key in enumerate(table.rows):
            if row_key.value == str(student_id):
                return idx
        return 0

    def on_input_submitted(self, event: Input.Submitted) -> None:
        """處理輸入送出"""
        if event.input.id == "input-student-id":
            # 學號輸入完成，跳到分數欄位
            score_input = self.query_one("#input-score", Input)
            score_input.focus()
        elif event.input.id == "input-score":
            # 分數輸入完成，跳到備註欄位
            note_input = self.query_one("#input-note", Input)
            note_input.focus()
        elif event.input.id == "input-note":
            # 備註輸入完成，執行記錄
            self._record_score()

    def _record_score(self) -> None:
        """記錄成績"""
        student_id_input = self.query_one("#input-student-id", Input)
        score_input = self.query_one("#input-score", Input)
        note_input = self.query_one("#input-note", Input)

        student_id = student_id_input.value.strip()
        score_text = score_input.value.strip()
        note = note_input.value.strip()

        if not student_id:
            self.notify("請輸入學號或姓名", severity="error")
            return

        # 搜尋學生（支援部分學號或姓名）
        students = self.student_service.search_students(student_id)

        if not students:
            self.notify(f"找不到學生: {student_id}", severity="error")
            return

        if len(students) > 1:
            self.notify(f"找到 {len(students)} 位學生，請輸入更完整的資訊", severity="warning")
            return

        student = students[0]

        # 解析分數
        try:
            score = float(score_text)
        except ValueError:
            self.notify("分數格式錯誤", severity="error")
            return

        # 記錄成績（依據當前模式）
        if self.current_mode == "interaction":
            self.grade_service.add_daily_interaction(
                class_id=self.current_class_id,
                student_id=student.id,
                score=score,
                recorded_by=1,  # 預設使用者 ID
                note=note if note else None
            )
            self.notify(
                f"✓ {student.name} ({student.student_id}) 加 {score} 分",
                title="記錄成功",
                severity="information"
            )

        # TODO: 處理其他模式（作業、期中、期末）

        # 清空輸入欄位
        student_id_input.value = ""
        score_input.value = "+1"
        note_input.value = ""

        # 重新載入表格
        self._load_students()

        # 焦點回到學號欄位
        student_id_input.focus()
