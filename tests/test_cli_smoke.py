"""Hermetic Console/CLI smoke test."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.export import initialize_default_data
from grade_tui.services.student import StudentService


def test_console_cli_smoke_is_hermetic(tmp_path):
    """Console 主流程應可在隔離副本與隔離 DB 上跑完。"""
    repo_root = Path(__file__).resolve().parents[1]
    isolated_root = tmp_path / "isolated_repo"
    shutil.copytree(repo_root / "src", isolated_root / "src")

    db_path = isolated_root / "data" / "grades.db"
    db = DatabaseConnection(db_path)
    db.initialize_schema()
    user, cls = initialize_default_data(db)

    student_service = StudentService(db)
    student = student_service.create_student("113213002", "CLI 測試學生", "資管系2")
    student_service.add_student_to_class(cls.id, student.id)
    db.close()

    export_path = isolated_root / "out" / "cli_smoke_export.xlsx"
    input_data = "\n".join(
        [
            "1",
            "113213002",
            "+1",
            "cli smoke",
            "",
            "2",
            "y",
            "1",
            "CLI作業",
            "100",
            "1.0",
            "",
            "",
            "2",
            "1",
            "113213002",
            "85",
            "cli assignment smoke",
            "",
            "3",
            "y",
            "",
            "",
            "",
            "",
            "3",
            "113213002",
            "88",
            "",
            "",
            "5",
            "113213002",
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
    ) + "\n"

    env = os.environ.copy()
    env["PYTHONPATH"] = str(isolated_root / "src")

    result = subprocess.run(
        [sys.executable, "-m", "grade_tui.console"],
        input=input_data,
        text=True,
        capture_output=True,
        cwd=isolated_root,
        env=env,
        timeout=30,
    )

    assert result.returncode == 0, result.stderr or result.stdout
    assert "成績管理系統 - Console 模式" in result.stdout
    assert "CLI 測試學生" in result.stdout
    assert "匯出完成" in result.stdout
    assert export_path.exists()

    verify_db = DatabaseConnection(db_path)
    interaction_row = verify_db.fetchone(
        "SELECT COUNT(*) AS count FROM daily_interactions WHERE class_id = ? AND student_id = ?",
        (cls.id, student.id),
    )
    assignment_row = verify_db.fetchone(
        "SELECT score FROM assignment_scores WHERE student_id = ?",
        (student.id,),
    )
    exam_row = verify_db.fetchone(
        """
        SELECT es.score
        FROM exam_scores es
        INNER JOIN exams e ON e.id = es.exam_id
        WHERE e.class_id = ? AND e.exam_type = 'midterm' AND es.student_id = ?
        """,
        (cls.id, student.id),
    )
    weights = {
        row["category"]: float(row["weight"])
        for row in verify_db.fetchall(
            "SELECT category, weight FROM grade_weights WHERE class_id = ?",
            (cls.id,),
        )
    }
    verify_db.close()

    assert interaction_row["count"] == 1
    assert float(assignment_row["score"]) == 85.0
    assert float(exam_row["score"]) == 88.0
    assert weights == {
        "interaction": 10.0,
        "worksheet": 0.0,
        "assignment": 30.0,
        "midterm": 30.0,
        "final": 30.0,
        "workshop": 0.0,
    }
