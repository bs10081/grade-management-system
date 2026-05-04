"""測試正式與 legacy 入口設定。"""
from pathlib import Path

import pytest

from grade_tui import app


def test_legacy_tui_entrypoint_exits_with_guidance(capsys):
    """舊 TUI 入口應明確拒絕啟動。"""
    with pytest.raises(SystemExit) as exc_info:
        app.main()

    captured = capsys.readouterr()
    assert exc_info.value.code == 1
    assert "TUI mode is unsupported; use grade-tui or ./run.sh" in captured.err


def test_pyproject_console_entrypoint_points_to_console():
    """正式 console script 應指向 Console 模組。"""
    pyproject_path = Path(__file__).resolve().parents[1] / "pyproject.toml"
    assert 'grade-tui = "grade_tui.console:main"' in pyproject_path.read_text(encoding="utf-8")
