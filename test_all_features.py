#!/usr/bin/env python3
"""Manual-only full console smoke runner with a safe temp database by default."""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parent
SRC_DIR = ROOT / "src"
VENV_DIR = ROOT / ".venv"
VENV_PYTHON = ROOT / ".venv" / "bin" / "python"

if (
    VENV_PYTHON.exists()
    and Path(sys.prefix).resolve() != VENV_DIR.resolve()
    and os.environ.get("GRADE_TUI_MANUAL_REEXEC") != "1"
):
    env = os.environ.copy()
    env["GRADE_TUI_MANUAL_REEXEC"] = "1"
    os.execve(str(VENV_PYTHON), [str(VENV_PYTHON), __file__, *sys.argv[1:]], env)

if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from grade_tui.console import ConsoleGradeSystem  # noqa: E402
from grade_tui.database.connection import DatabaseConnection  # noqa: E402


LIVE_DB_PATH = ROOT / "data" / "grades.db"
DEFAULT_SNAPSHOT = ROOT / "data" / "grades.db.backup-20260420-231949"
SMOKE_STUDENT_ID = "990000001"


def fingerprint(path: Path) -> tuple[int, int, str]:
    data = path.read_bytes()
    stat = path.stat()
    return stat.st_size, stat.st_mtime_ns, hashlib.sha256(data).hexdigest()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Manual-only full console smoke. Default: seeded temp DB, never live DB in-place."
    )
    parser.add_argument(
        "--db",
        type=Path,
        help="Copy this DB into a temp workspace before running. Omit to use a seeded temp DB.",
    )
    parser.add_argument(
        "--in-place",
        action="store_true",
        help="Run directly against --db without copying. Requires --allow-live-db.",
    )
    parser.add_argument(
        "--allow-live-db",
        action="store_true",
        help="Required together with --in-place to acknowledge live DB writes.",
    )
    parser.add_argument(
        "--keep-workdir",
        action="store_true",
        help="Keep the temp workspace for inspection after the run.",
    )
    return parser


def ensure_smoke_fixture(db: DatabaseConnection) -> tuple[int, int]:
    user_row = db.fetchone(
        "SELECT id FROM users WHERE username = ?",
        ("manual_smoke_teacher",),
    )
    if user_row:
        user_id = user_row["id"]
    else:
        user_id = db.execute(
            "INSERT INTO users (username, display_name, role) VALUES (?, ?, ?)",
            ("manual_smoke_teacher", "Manual Smoke Teacher", "teacher"),
        ).lastrowid

    student_row = db.fetchone(
        "SELECT id FROM students WHERE student_id = ?",
        (SMOKE_STUDENT_ID,),
    )
    if student_row:
        student_id = student_row["id"]
    else:
        student_id = db.execute(
            "INSERT INTO students (student_id, name, department) VALUES (?, ?, ?)",
            (SMOKE_STUDENT_ID, "Smoke Student", "資管系2"),
        ).lastrowid

    class_row = db.fetchone(
        "SELECT id FROM classes WHERE name = ? AND created_by = ?",
        ("Console Smoke Class", user_id),
    )
    if class_row:
        class_id = class_row["id"]
    else:
        class_id = db.execute(
            "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
            ("Console Smoke Class", 2026, 2, user_id),
        ).lastrowid

    db.execute(
        "INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?, ?)",
        (class_id, student_id),
    )
    return user_id, class_id


def prepare_db(args: argparse.Namespace, workspace_dir: Path) -> tuple[DatabaseConnection, str]:
    if args.in_place:
        if not args.db:
            raise SystemExit("--in-place 需要搭配 --db。")
        if not args.allow_live_db:
            raise SystemExit("--in-place 需要額外加上 --allow-live-db。")
        db = DatabaseConnection(args.db.expanduser().resolve())
        db.connect()
        return db, f"live in-place: {Path(db.db_path)}"

    db_path = workspace_dir / "manual_full_smoke.db"
    if args.db:
        source = args.db.expanduser().resolve()
        if not source.exists():
            raise SystemExit(f"找不到指定的 DB: {source}")
        shutil.copy2(source, db_path)
        return DatabaseConnection(db_path), f"temp copy of {source}"

    if DEFAULT_SNAPSHOT.exists():
        shutil.copy2(DEFAULT_SNAPSHOT, db_path)
        db = DatabaseConnection(db_path)
        db.connect()
        return db, f"temp copy of snapshot {DEFAULT_SNAPSHOT}"

    db = DatabaseConnection(db_path)
    db.initialize_schema()
    return db, "seeded temp DB"


def run_console_sequence(db: DatabaseConnection, workspace_dir: Path) -> int:
    user_id, class_id = ensure_smoke_fixture(db)
    export_path = workspace_dir / "full_smoke_export.xlsx"

    test_inputs = iter(
        [
            "1",
            SMOKE_STUDENT_ID,
            "+2",
            "excellent",
            "",
            "2",
            "y",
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
            "30",
            "30",
            "30",
            "7",
            str(export_path),
            "y",
            "0",
        ]
    )

    live_before = fingerprint(LIVE_DB_PATH)

    with patch("grade_tui.console.get_db", return_value=db), patch(
        "grade_tui.console.close_db", side_effect=db.close
    ), patch("builtins.input", lambda _="": next(test_inputs)):
        system = ConsoleGradeSystem()
        system.current_user_id = user_id
        system.current_class_id = class_id
        system.run()

    live_after = fingerprint(LIVE_DB_PATH)

    print()
    print("=" * 60)
    print("驗證結果")
    print("=" * 60)
    print(f"Live DB 未改動: {'YES' if live_before == live_after else 'NO'}")
    print(f"匯出檔案存在: {'YES' if export_path.exists() else 'NO'}")
    print(f"工作目錄: {workspace_dir}")
    print(f"暫存 DB: {db.db_path}")
    print(f"匯出檔案: {export_path}")

    if live_before != live_after:
        print("✗ 偵測到 live DB fingerprint 改變。")
        return 1

    if not export_path.exists():
        print("✗ 匯出檔案不存在。")
        return 1

    print("✓ Manual-only full smoke 完成。")
    return 0


def main() -> int:
    args = build_parser().parse_args()
    workspace_dir = Path(tempfile.mkdtemp(prefix="grade-tui-manual-full-"))

    print("MANUAL ONLY")
    print("預設只使用 temp DB 或 DB 複本，不會直接寫入 data/grades.db。")
    if args.in_place:
        print("警告: 你已選擇 in-place 模式，腳本將直接操作指定 DB。")

    try:
        db, source_desc = prepare_db(args, workspace_dir)
        print(f"資料來源: {source_desc}")
        return run_console_sequence(db, workspace_dir)
    finally:
        if args.keep_workdir:
            print(f"保留工作目錄供檢查: {workspace_dir}")
        else:
            shutil.rmtree(workspace_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
