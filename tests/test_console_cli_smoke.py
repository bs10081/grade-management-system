"""Hermetic smoke tests for the console entrypoint."""

from __future__ import annotations

import hashlib
from pathlib import Path
from unittest.mock import patch

import pytest

from grade_tui import console
from grade_tui.database.connection import DatabaseConnection


ROOT = Path(__file__).resolve().parents[1]
LIVE_DB_PATH = ROOT / "data" / "grades.db"
SMOKE_STUDENT_ID = "990000001"


def _fingerprint(path: Path) -> tuple[int, int, str]:
    data = path.read_bytes()
    stat = path.stat()
    return stat.st_size, stat.st_mtime_ns, hashlib.sha256(data).hexdigest()


def _seed_smoke_db(db: DatabaseConnection) -> None:
    db.execute(
        "INSERT INTO users (id, username, display_name, role) VALUES (?, ?, ?, ?)",
        (1, "smoke_teacher", "Smoke Teacher", "teacher"),
    )
    db.execute(
        "INSERT INTO classes (id, name, year, semester, created_by) VALUES (?, ?, ?, ?, ?)",
        (1, "Console Smoke Class", 2026, 2, 1),
    )
    db.execute(
        "INSERT INTO students (id, student_id, name, department) VALUES (?, ?, ?, ?)",
        (1, SMOKE_STUDENT_ID, "Smoke Student", "資管系2"),
    )
    db.execute(
        "INSERT INTO class_students (class_id, student_id) VALUES (?, ?)",
        (1, 1),
    )


@pytest.fixture
def hermetic_console_db(tmp_path):
    db_path = tmp_path / "console_cli_smoke.db"
    db = DatabaseConnection(db_path)
    db.initialize_schema()
    _seed_smoke_db(db)
    yield db
    db.close()


def test_console_main_full_flow_is_hermetic(hermetic_console_db, monkeypatch, capsys, tmp_path):
    export_path = tmp_path / "smoke_export.xlsx"
    # CI / 乾淨 checkout 沒有 git-ignore 的真實 PII DB：缺席時只要求它不被建立。
    live_before = _fingerprint(LIVE_DB_PATH) if LIVE_DB_PATH.exists() else None

    test_inputs = iter(
        [
            "1",
            SMOKE_STUDENT_ID,
            "+2",
            "excellent",
            "",
            "2",
            "y",
            "1",
            "Smoke 作業",
            "100",
            "1.0",
            "",
            "",
            "2",
            "1",
            SMOKE_STUDENT_ID,
            "95",
            "well done",
            "",
            "3",
            "y",
            "Smoke 期中考",
            "",
            "",
            "",
            "3",
            SMOKE_STUDENT_ID,
            "88",
            "",
            "",
            "5",
            SMOKE_STUDENT_ID,
            "6",
            "10",
            "0",
            "30",
            "30",
            "30",
            "0",
            "7",
            "1",
            str(export_path),
            "y",
            "0",
        ]
    )

    monkeypatch.setattr("builtins.input", lambda _: next(test_inputs))

    def unexpected_default_get_db(*_args, **_kwargs):
        raise AssertionError("unexpected fallback to default get_db()")

    with patch("grade_tui.console.get_db", return_value=hermetic_console_db), patch(
        "grade_tui.console.close_db", side_effect=hermetic_console_db.close
    ), patch(
        "grade_tui.database.connection.get_db", side_effect=unexpected_default_get_db
    ):
        console.main()

    output = capsys.readouterr().out

    if live_before is None:
        assert not LIVE_DB_PATH.exists(), "console main() 不得建立 data/grades.db"
    else:
        assert _fingerprint(LIVE_DB_PATH) == live_before
    assert export_path.exists()
    assert "成績管理系統 - Console 模式" in output
    assert "課堂互動加分模式" in output
    assert "Smoke Student 加 +2.0 分" in output
    assert "Smoke 作業" in output
    assert "作業成績已記錄" in output
    assert "Smoke 期中考" in output
    assert "考試成績已記錄" in output
    assert "學生: Smoke Student" in output
    assert "權重設定完成" in output
    assert "匯出完成！" in output
    assert str(export_path) in output

    assignment_row = hermetic_console_db.fetchone(
        """
        SELECT score
        FROM assignment_scores
        WHERE student_id = 1
        """,
    )
    exam_row = hermetic_console_db.fetchone(
        """
        SELECT score
        FROM exam_scores
        WHERE student_id = 1
        """,
    )
    weight_rows = hermetic_console_db.fetchall(
        "SELECT category, weight FROM grade_weights WHERE class_id = ? ORDER BY category",
        (1,),
    )

    assert hermetic_console_db.fetchone(
        "SELECT COUNT(*) AS count FROM daily_interactions WHERE class_id = ? AND student_id = ?",
        (1, 1),
    )["count"] == 1
    assert float(assignment_row["score"]) == 95.0
    assert float(exam_row["score"]) == 88.0
    assert {row["category"]: float(row["weight"]) for row in weight_rows} == {
        "assignment": 30.0,
        "final": 30.0,
        "interaction": 10.0,
        "midterm": 30.0,
        "workshop": 0.0,
        "worksheet": 0.0,
    }
