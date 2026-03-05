"""
成績管理系統 TUI 主程式
"""
import sys
from pathlib import Path
from textual.app import App, ComposeResult
from textual.binding import Binding

from .screens.main import MainScreen
from .database.connection import get_db, close_db


class GradeTUIApp(App):
    """成績管理系統 TUI 應用程式"""

    CSS_PATH = "styles.tcss"
    TITLE = "成績管理系統 TUI"
    SUB_TITLE = "快速、高效的終端介面"

    BINDINGS = [
        Binding("ctrl+q", "quit", "離開"),
        Binding("escape", "quit", "離開", show=False),
        Binding("ctrl+c", "quit", "離開", show=False),
        Binding("f1", "help", "說明"),
    ]

    def on_mount(self) -> None:
        """應用程式啟動"""
        # 初始化資料庫
        get_db()
        # 切換到主畫面
        self.push_screen(MainScreen())

    def action_help(self) -> None:
        """顯示說明"""
        self.notify("按 Ctrl+Q 或 ESC 離開程式", title="說明", severity="information")

    def on_unmount(self) -> None:
        """應用程式關閉"""
        close_db()


def main():
    """主程式入口"""
    app = GradeTUIApp()
    app.run()


if __name__ == "__main__":
    main()
