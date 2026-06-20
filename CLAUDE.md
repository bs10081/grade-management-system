# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

成績管理系統 — a Traditional-Chinese terminal grade manager for a single teacher running one class per semester. The codebase, comments, UI strings, and tests are all in Chinese; match that when editing. **Console mode is the only supported runtime** — there is no GUI/TUI (the old Textual TUI was removed; `python -m grade_tui.app` no longer exists and any reference to it is stale).

## Commands

Always work inside the venv (`source .venv/bin/activate`); `uv` is used for env/install.

```bash
uv venv && source .venv/bin/activate && uv pip install -e ".[dev]"   # dev setup

./run.sh                       # bootstrap DB (if missing) + launch console
grade-tui                      # launch (installed console script)
python -m grade_tui.console    # launch from source checkout

python -m pytest               # full suite — pytest config auto-adds --cov (coverage + htmlcov/)
python -m pytest tests/test_grade_service.py::test_name   # single test
python -m pytest --no-cov tests/test_x.py    # skip the forced coverage when iterating

ruff check src tests           # lint (rules E,F,I,N,W; line-length 100)
black src tests                # format (line-length 100)

python scripts/import_students.py [path/to/students.xlsx]   # init default user/class/weights; optional student import
```

## Architecture

Three layers, strict downward dependency: **console.py (UI) → services/ (logic) → database/ (persistence)**. Services never call into the console; the console orchestrates services.

- `src/grade_tui/console.py` — the entire interactive UI. `ConsoleGradeSystem` holds one instance of every service plus session state (`current_class_id`, `current_user_id`). `_show_main_menu()` dispatches numbered choices to `_*_mode()` methods. `main()` is the entrypoint and wraps everything in try/finally → `close_db()`.
- `src/grade_tui/services/` — one service per domain: `student` (incl. rapidfuzz name search), `grade` (interactions, assignments, exams, weights, attendance, week math), `class_service` (class selection, semester config + lock), `export` (Excel + `initialize_default_data`), `group_service` (Season AI Workflow grouping), `audit_service`. Each takes an optional `db` and falls back to the global singleton.
- `src/grade_tui/database/` — `connection.py` (`DatabaseConnection`, migrations, `get_db`/`close_db` singleton), `models.py` (frozen dataclasses), `schema.sql`.

### Database conventions (important)

- **Singleton in production, injected in tests.** `get_db()` lazily builds one `DatabaseConnection` at `data/grades.db` and runs `initialize_schema()`. Services default to it. Tests instead construct `DatabaseConnection(tmp_path / "...")` (or `:memory:`) and **pass it into every service constructor** — never rely on the global in tests. See the `db` fixture in `tests/test_grade_service.py`.
- **Transactions are explicit by design.** The connection opens with `isolation_level=None` (autocommit), so `execute()` commits immediately. For atomicity use the `transaction()` context manager (explicit `BEGIN`/`COMMIT`/`ROLLBACK`). This pairing is intentional — don't "fix" it by adding an isolation level.
- **Schema = baseline + tracked migrations.** New DBs get the full current structure from `schema.sql`. Existing DBs are upgraded by migration handlers registered in `DatabaseConnection._migration_handlers()`, recorded in the `schema_migrations` table, each guarded by `_column_exists`/`_table_exists`/`_index_exists` so they're idempotent. The `.sql` files in the top-level `migrations/` directory are **reference copies only** — the executed source of truth is the handler code in `connection.py`. When adding a schema change: update `schema.sql` AND add a new numbered handler to the tuple.

### Cross-cutting rules

- **Every write is audited.** After a successful insert/update, the console calls `self.audit_service.log(user_id, action, table_name, record_id, ...)`. Keep this up for new mutations.
- **Semester lock gates all grade writes.** `GradeService._ensure_semester_unlocked()` raises `SemesterLockedError` when a class `is_locked`. Grade-mutating service methods must call it; the console surfaces the error.
- **Single user, single active class.** `current_user_id` is hardcoded to `1` (placeholder for future auth); `current_class_id` is persisted in the `settings` table via `class_service`.

## Grade calculation & policy (domain logic that's easy to get wrong)

- Total grade lives in `StudentGradeSummary.with_total(weights, midterm_max_score, final_max_score)` (in `models.py`). It **normalizes exam raw scores to a 100-point scale** before weighting, then divides by the sum of present weights — so a missing category doesn't drag the average down.
- Exam max scores are configurable per class (`classes.midterm_max_score` / `final_max_score`, default 100) and set via the semester-settings menu.
- **Pass-line policy is deliberately split:** an *individual exam* is failing (red) when the **raw** score `< 60`, NOT a percentage. The *overall* semester grade still uses the weighted 100-point computation above. Don't unify these.
- Categories are exactly `interaction`, `assignment`, `midterm`, `final` (enforced by a CHECK constraint on `grade_weights`).
- Week numbers are derived from `classes.semester_start_date` + `total_weeks` (16 or 18) by `GradeService.get_current_week()` / `get_date_for_week()`.

## Excel export

`ExcelService.create_grade_excel()` produces a 4-sheet workbook (總覽 / 平時成績 / 作業 / 考試) with dynamically generated date and assignment columns. The older single-sheet `export_to_excel()` is kept for back-compat. See `EXCEL_MULTI_SHEET_README.md` for sheet/column layout.

## Notes

- `.env` holds SMTP creds (`NCNU_SMTP_*`); it's gitignored. Some entries in `.claude/settings.local.json` reference an email feature (`send_grade_emails.py`, `email_service.py`) that is not present in the current tree — treat as out-of-tree/other-branch, don't assume it exists.
- `data/` contains `grades.db` plus timestamped backups; `*.db` is gitignored.
- The pytest suite is `tests/` only (`testpaths = ["tests"]`, 123 tests, all green). Root-level `test_*.py` (`test_all_features.py`, `test_manual.py`, `test_week_manual.py`) and `scripts/test_features.py` are manual/legacy scripts that pytest does **not** collect — don't treat them as the test suite.
