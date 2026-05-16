"""測試 console script 入口設定。"""
from pathlib import Path


def test_pyproject_console_entrypoint_points_to_console():
    """正式 console script 應指向 Console 模組。"""
    pyproject_path = Path(__file__).resolve().parents[1] / "pyproject.toml"
    assert 'grade-tui = "grade_tui.console:main"' in pyproject_path.read_text(encoding="utf-8")


def test_textual_not_in_pyproject_dependencies():
    """textual 已移除出依賴（停用 TUI 模式）。"""
    pyproject_path = Path(__file__).resolve().parents[1] / "pyproject.toml"
    assert "textual" not in pyproject_path.read_text(encoding="utf-8")
