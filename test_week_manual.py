#!/usr/bin/env python3
"""Manual-only week-feature runner with a safe temp database by default."""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path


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

from grade_tui.database.connection import DatabaseConnection  # noqa: E402
from grade_tui.services.class_service import ClassService  # noqa: E402
from grade_tui.services.grade import GradeService  # noqa: E402


LIVE_DB_PATH = ROOT / "data" / "grades.db"
DEFAULT_SNAPSHOT = ROOT / "data" / "grades.db.backup-20260420-231949"
SMOKE_STUDENT_ID = "990000001"


def fingerprint(path: Path) -> tuple[int, int, str]:
    data = path.read_bytes()
    stat = path.stat()
    return stat.st_size, stat.st_mtime_ns, hashlib.sha256(data).hexdigest()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Manual-only week-feature runner. Default: seeded temp DB or a temp copy."
    )
    parser.add_argument(
        "--db",
        type=Path,
        help="Copy this DB into a temp workspace before running. Omit to use a safe temp DB.",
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


def ensure_smoke_fixture(db: DatabaseConnection) -> tuple[int, int, int]:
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
        ("Week Smoke Class", user_id),
    )
    if class_row:
        class_id = class_row["id"]
    else:
        class_id = db.execute(
            "INSERT INTO classes (name, year, semester, created_by) VALUES (?, ?, ?, ?)",
            ("Week Smoke Class", 2026, 2, user_id),
        ).lastrowid

    db.execute(
        "INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?, ?)",
        (class_id, student_id),
    )
    return user_id, student_id, class_id


def prepare_db(args: argparse.Namespace, workspace_dir: Path) -> tuple[DatabaseConnection, str]:
    if args.in_place:
        if not args.db:
            raise SystemExit("--in-place 需要搭配 --db。")
        if not args.allow_live_db:
            raise SystemExit("--in-place 需要額外加上 --allow-live-db。")
        db = DatabaseConnection(args.db.expanduser().resolve())
        db.connect()
        return db, f"live in-place: {Path(db.db_path)}"

    db_path = workspace_dir / "manual_week.db"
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


def run_week_sequence(db: DatabaseConnection) -> int:
    user_id, student_id, class_id = ensure_smoke_fixture(db)
    class_service = ClassService(db)
    grade_service = GradeService(db)

    live_before = fingerprint(LIVE_DB_PATH)
    start_date = date(2026, 2, 24)

    class_service.update_semester_config(
        class_id=class_id,
        semester_start_date=start_date,
        total_weeks=16,
    )

    first_week = grade_service.add_daily_interaction(
        class_id=class_id,
        student_id=student_id,
        score=1.5,
        recorded_by=user_id,
        interaction_date=start_date,
        note="第 1 週互動",
    )
    second_week = grade_service.add_daily_interaction(
        class_id=class_id,
        student_id=student_id,
        score=2.0,
        recorded_by=user_id,
        interaction_date=start_date + timedelta(days=7),
        note="第 2 週互動",
    )
    summary = grade_service.get_week_summary(class_id)

    print("=" * 60)
    print("手動週次驗證")
    print("=" * 60)
    print(f"班級 ID: {class_id}")
    print(f"學生 ID: {student_id} / 學號: {SMOKE_STUDENT_ID}")
    print(f"學期開始日期: {start_date}")
    print(f"第 1 週日期: {grade_service.get_date_for_week(class_id, 1)}")
    print(f"第 2 週日期: {grade_service.get_date_for_week(class_id, 2)}")
    print(f"第 1 週記錄: week_number={first_week.week_number}, score={first_week.score}")
    print(f"第 2 週記錄: week_number={second_week.week_number}, score={second_week.score}")
    print(f"週次摘要: {summary}")

    live_after = fingerprint(LIVE_DB_PATH)
    print(f"Live DB 未改動: {'YES' if live_before == live_after else 'NO'}")

    if live_before != live_after:
        print("✗ 偵測到 live DB fingerprint 改變。")
        return 1
    if summary.get(1) != 1 or summary.get(2) != 1:
        print("✗ 週次摘要不符合預期。")
        return 1

    print("✓ Week manual 驗證完成。")
    return 0


def main() -> int:
    args = build_parser().parse_args()
    workspace_dir = Path(tempfile.mkdtemp(prefix="grade-tui-manual-week-"))

    print("MANUAL ONLY")
    print("預設只使用 temp DB 或 DB 複本，不會直接寫入 data/grades.db。")
    if args.in_place:
        print("警告: 你已選擇 in-place 模式，腳本將直接操作指定 DB。")

    try:
        db, source_desc = prepare_db(args, workspace_dir)
        print(f"資料來源: {source_desc}")
        return run_week_sequence(db)
    finally:
        if args.keep_workdir:
            print(f"保留工作目錄供檢查: {workspace_dir}")
        else:
            shutil.rmtree(workspace_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
