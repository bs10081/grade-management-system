# Repository Guidelines

## Project Overview

成績管理系統 for NCNU courses. Two cooperating halves in one repo:

1. **Python console system** (`src/grade_tui/`) — the authoritative gradebook: student roster, classroom interaction points, assignments/worksheets, exams, attendance, weighted semester total, Excel export, grade emails. Only the **Console** mode is supported; the old Textual TUI is removed.
2. **PaperGrade** (`papergrade-web/`, `papergrade-demo/`) — the paper-QR scan-to-grade workflow: per-student A4 worksheets with QR tokens, TA scanner, teacher governance, PostgreSQL-backed Next.js app. **`papergrade-demo/` is deprecated (2026-10-10)**: the web app's `/ta/scan` and `/m/scan` replace it; the directory is kept only for token-algorithm parity (`app.js`) and provenance — do not serve or extend it.

Live data lives in `data/grades.db` (SQLite, git-ignored). Current classes: `id=1 管理學 (2026-2)`, `id=2 線性代數 (2026-1)`.

## Architecture & Data Flow

### Python half — strict three-layer flow

```
console.py (ConsoleGradeSystem)      UI + input loops only
   ↓ constructor injection
services/*.py (GradeService, StudentService, ClassService,
              ExcelService, GroupService, AuditService, EmailService)
   ↓ SQL via DatabaseConnection
database/connection.py + database/schema.sql
   ↓
data/grades.db
```

- `ConsoleGradeSystem.__init__` calls `get_db()` once and injects the same handle into every service (`src/grade_tui/console.py:21-28`). Services accept `db: Optional[DatabaseConnection] = None` and fall back to `get_db()`.
- `get_db()` is a module-global singleton (`src/grade_tui/database/connection.py:539`) that runs `initialize_schema()` on first call. Default path resolves to `<repo>/data/grades.db`. `close_db()` tears it down; `main()` calls it in `finally`.
- SQLite is opened with `isolation_level=None` (autocommit) **on purpose**. Atomicity comes only from the explicit `db.transaction()` context manager (`BEGIN`/`COMMIT`/`ROLLBACK`). Never assume a bare `db.execute()` is transactional.
- `PRAGMA foreign_keys = ON` and `row_factory = sqlite3.Row` are set in `connect()`; rows are read by column name (`row["name"]`).
- Schema = `schema.sql` (base) + tracked migrations. `schema_migrations` table gates `_apply_migration_*` handlers; each is idempotent and guarded by `_column_exists` / `_table_exists` / `_index_exists`.

### PaperGrade web half — four layers

```
app/**/page.tsx + components/*.tsx     React UI
   ↓ fetch
app/api/**/route.ts                    thin: session, zod validation, error envelope
   ↓
lib/domain/*-service.ts                ownership, authorization, scoring, governance rules
   ↓
lib/repository/repository.ts           replaceable contract
   ├─ memory.ts                       process-wide demo seed
   └─ postgres-snapshot.ts            SERIALIZABLE transaction adapter
```

Repository is chosen at runtime by `PAPERGRADE_REPOSITORY` (falls back to `postgres` when `DATABASE_URL` is set, else `memory`) via `withRepository("read" | "write", fn)` in `lib/repository/provider.ts`. Write transactions run `SERIALIZABLE` + a global `pg_advisory_xact_lock` — correctness-first, deliberately serialized.

### Paper round-trip (the real data flow)

```
scripts/generate_la_worksheet.py  →  A4 PDF, one page/student, QR payload "PGD:<token>"
papergrade-demo (browser scanner) →  TA scans QR + Code128 score sheet → grades CSV
scripts/import_la_grades.py       →  validates CSV against the session JSON, writes grades.db
```

`scripts/papergrade_tokens.py` is the Python twin of the token algorithm in `papergrade-demo/app.js` — they must stay bit-for-bit equivalent, or printed QRs stop scanning.

## Key Directories

| Path | Purpose |
|---|---|
| `src/grade_tui/console.py` | Entire console UI (1917 lines, one class, menu 1–13 + `c` + `0`) |
| `src/grade_tui/services/` | All business rules; `grade.py` is the gradebook core |
| `src/grade_tui/database/` | `connection.py` (conn + migrations), `schema.sql`, `models.py` (frozen dataclasses) |
| `scripts/` | One-shot operational scripts: roster/grade import, worksheet PDF, email sending, dedupe |
| `tests/` | pytest suite (16 `test_*.py` files, 184 tests) |
| `papergrade-web/` | Next.js 16 app: `app/`, `components/`, `lib/`, `tests/`, `db/migrations/`, `scripts/` |
| `papergrade-demo/` | **Deprecated** zero-build browser scanner (kept for token parity + provenance only; not served) |
| `docs/` | Design/spec archive; `system-architecture.md`, `data-model.md`, `qr-paper-workflow.md`, `migration-from-grade-tui.md` are the references |
| `migrations/` | Legacy `.sql` files kept for provenance only — **not** read by the runtime migrator |
| `data/`, `output/` | Live DB + generated exports/previews (git-ignored, PII) |

## Development Commands

Python (uv is the package manager; `.venv/` is committed-adjacent, not committed):

```bash
uv venv && source .venv/bin/activate
uv pip install -e ".[dev]"          # runtime + pytest/black/ruff
./run.sh                            # initializes data/grades.db via scripts/import_students.py if missing, then launches
grade-tui                           # official entrypoint (= grade_tui.console:main)
PYTHONPATH=src python -m grade_tui.console
python -m pytest -q --no-cov        # 184 tests, ~4s
python -m pytest tests/test_grade_policy.py -q
python -m pytest tests/test_console.py::TestConsoleGradeSystem::test_init -q
```

Web (`papergrade-web/`, Node ≥ 20.9, verified on 22, npm):

```bash
cd papergrade-web
npm install
npm run dev                         # http://localhost:3000
npm test                            # vitest run — 60 tests / 14 files
npm run typecheck                   # tsc --noEmit
npm run build && npm start
npm run db:migrate                  # tsx scripts/migrate.ts (PostgreSQL)
npm run db:verify                   # tsx scripts/verify-db.ts
```

Legacy SQLite → PostgreSQL migration (read-only source, explicit gates):

```bash
npm run legacy:export -- --source ../data/grades.db --output plan.json --report report.json --strict
npm run legacy:import -- --plan plan.json                       # dry plan check
PAPERGRADE_ALLOW_LEGACY_IMPORT=1 npm run legacy:import -- --plan plan.json --apply
```

Docker/Postgres: `papergrade-web/compose.yaml` (needs `PAPERGRADE_DB_PASSWORD`, token keys).

## Code Conventions & Common Patterns

### Python

- **Docstrings and UI strings are Chinese.** Match the surrounding language: module/class/method docstrings in Chinese, `print()` messages in Chinese with `✓` / `✗` / `⚠` prefixes.
- **Models are `@dataclass(frozen=True)`** (`src/grade_tui/database/models.py`). Never mutate a model; build a new one with `dataclasses.replace` (see `StudentGradeSummary.with_total`, `models.py:202`).
- **Row → model mappers are private `_row_to_*` methods** in each service (`_row_to_assignment`, `_row_to_exam`, `_row_to_attendance_record`, …). Add new columns by extending the mapper, not by reading raw rows in the UI layer.
- **Guards are private `_ensure_*` / `_validate_*` methods** that raise `ValueError` with a Chinese message, e.g. `GradeService._validate_exam_type`, `_validate_max_score`, `_ensure_class_exists`, `_ensure_student_enrolled` (`services/grade.py:1006-1044`).
- **Semester lock is a write gate.** Every grade write path calls `self._ensure_semester_unlocked(class_id)` first and raises `SemesterLockedError` (`services/grade.py:22,38`). New write APIs must call it too.
- **Six grade categories are fixed strings**, enforced by SQLite `CHECK`: `interaction`, `worksheet`, `assignment`, `midterm`, `final`, `workshop` (`schema.sql:67`). `assignments.category` is only `assignment | worksheet` (`schema.sql:101`); `exams.exam_type` is `midterm | final | workshop`; `attendance_records.record_type` is `absent | late | leave`.
- **`None` vs `0` is meaningful and load-bearing**: `None` = the class has no such item (its weight is excluded from the denominator); `0` = the student missed it and scores zero. `with_total` divides by the sum of weights that actually exist — weights are NOT required to sum to 100. This is the single total-score formula in the system; do not add a second one.
- **Leave bypass is derived, never stored**: an assignment with `lesson_date` is bypassed when the student has a `leave` attendance record on that date (`GradeService.get_leave_bypassed_assignment_ids`, `services/grade.py:520`). Compute it; never persist a flag.
- **Auditing is mandatory for mutations.** Console writes call `self.audit_service.log(...)` after each mutation (`console.py:332,418,603,673,968,1066,…`). `audit_log` is append-only with `action IN ('INSERT','UPDATE','DELETE')` and old/new values.
- **Migrations are Python handlers, not SQL files.** Add `_apply_migration_NNN_description()` in `connection.py`, register it in `_migration_handlers()` (`:160`), make it idempotent, and guard `ALTER TABLE` with `_column_exists`. SQLite cannot alter a `CHECK` in place → rebuild the table (`_apply_migration_007`, `_apply_migration_011`). When a rebuild touches a table with `ON DELETE CASCADE` children, close `foreign_keys` around the `DROP TABLE` (see `scripts/reclassify_to_exam.py` docstring).
- Version `008` is intentionally absent from `_migration_handlers()` — it was consumed by the one-off `scripts/reclassify_to_exam.py` as a provenance marker. Do not reuse it.
- **Known schema drift: `students.notes`.** The live `data/grades.db` has `notes TEXT` (added ad hoc by `scripts/import_la_roster.py`), but `schema.sql` and every migration handler lack it. A freshly initialized DB therefore fails `select ... coalesce(s.notes,'')` used by `scripts/generate_la_worksheet.py:87`. Any new column like this needs a real `_apply_migration_012_*` handler plus a `schema.sql` entry.
- **Scripts are standalone**: `#!/usr/bin/env python3`, `sys.path.insert(0, <repo>/src)`, `def main() -> int`, `if __name__ == "__main__"`. Import via `from grade_tui...`, never relative imports.
- **Shared script discipline** (see the docstrings of `scripts/import_la_roster.py`, `import_la_grades.py`, `dedupe_la_interactions.py`): one transaction, ROLLBACK on any failure, idempotent re-runs, write `audit_log`, touch only the target class, and default to dry-run with `--commit` to write. argparse flags use `--csv/--session/--commit/--date/--week/--out`.
- Formatting: `black` and `ruff` both at `line-length = 100`, `target-version = py310`; ruff rules `E,F,I,N,W` (`pyproject.toml:29-36`).

### TypeScript / Next.js

- `strict: true`, `moduleResolution: "bundler"`, `@/*` path alias → repo root. No `any` escape hatches; domain types live in `lib/domain/types.ts` (`Role = "student" | "assistant" | "teacher"`).
- **Every API route is the same shape** (copy `app/api/grades/route.ts`): `try { requireUser(await getCurrentUser()) → rate limit → zod `.parse() → withRepository("write", fn) → ok(...) } catch (error) { return apiError(error) }`.
- **Errors are `DomainError(code, status, message, details)`** built from the `errors` factory (`lib/domain/errors.ts`); `apiError` maps them to `{ error: { code, message, details } }`, zod to `VALIDATION_ERROR`, everything else to a logged `INTERNAL_ERROR`. Add new codes to `errors`, never throw bare `Error` from a domain service.
- Success envelope is `{ data }` via `ok()`; student-facing responses must go through `privateNoStore()` (`lib/http.ts`).
- **Writes require `Idempotency-Key` (≤128 chars) and `expectedVersion`** optimistic locking; overwrite of an existing grade needs explicit `confirmOverwrite`. Reuse of a key with a different payload → `IDEMPOTENCY_MISMATCH`.
- Locks/states map to status codes: `COURSE_LOCKED`/`GRADE_LOCKED` = 423, conflicts = 409, `RATE_LIMITED` = 429 with `retry-after`.
- **Opaque tokens**: `crypto.randomBytes` → alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no `0/O/1/I/L`) + generalized-Damm check character (`lib/domain/token.ts`). Payloads carry no name, student ID, course, or assessment ID.
- Authorization is role-based and ownership-checked on every read; foreign student tokens return `404 TOKEN_NOT_FOUND` (identical to nonexistent) to block enumeration.
- **Three auth modes** (`lib/auth/config.ts`): `demo` (右上角切換身分，只給隔離展示站)、`local` (帳號密碼：學生用 `student_id`、教職用 `app_users.username`，scrypt 憑證在 `user_credentials`，session 走 `web_sessions`)、`oidc` (學校 IdP + PKCE)。非 demo 模式一律用 `APPLICATION_SESSION_COOKIE` + `getCurrentUser()`。
- **Page gating lives in section layouts** (`app/ta`, `app/m`, `app/teacher`, `app/audit`, `app/student`, `app/p` → `requireRoles(roles, returnTo)` in `lib/auth/page-guard.ts`): 未登入 → `/api/auth/login?returnTo=…`，身分不符 → `/auth/error?code=FORBIDDEN`。Guarded layouts MUST `export const dynamic = "force-dynamic"`，否則 build 時（無 env）會被當成靜態頁預渲染，正式環境直接吐出快取的已登入畫面。
- **Redirects and cookies are request-derived, never `PAPERGRADE_BASE_URL`-derived.** Use `requestOrigin(request)` + `cookieSecure(origin)` from `lib/auth/config.ts` for any in-app redirect or session cookie; `PAPERGRADE_BASE_URL` is only for OIDC `redirect_uri` and printed QR URLs. `Host` is client-controlled, so every request must pass `isHostAllowed` (`PAPERGRADE_ALLOWED_HOSTS`, default loopback-only) → 400 `INVALID_HOST`. CSRF rule for auth POSTs: if an `Origin` header is present it MUST equal the request's own origin.
- Client-side QR payload stripping is `lib/scan-token.ts` (`extractScannedToken`) — never import `lib/domain/token` in client components (top-level `node:crypto`).
- SQL schema changes go in `papergrade-web/db/migrations/NNNN_*.sql`, applied by `npm run db:migrate`.
- **Design system: coss ui + Tailwind v4.** All UI uses `components/ui/*` primitives + Tailwind utilities with semantic tokens (`bg-card`, `text-muted-foreground`, `Badge variant=success|warning|error`, `Field`/`Input`/`Select` forms); never add hand-written component classes. Tokens live in `app/globals.css `:root`; layout primitives (`page-width`/`eyebrow` `@utility`, `ui-*` shell/scanner/print classes in `app/ui.css`) are the only CSS classes allowed. Serif display numerals/headings: `font-heading`. Breakpoints: `max-[1000px]:` / `max-[680px]:`. Full rules: `docs/design-system.md` + `docs/design-system-conventions.md`.

## Important Files

- `src/grade_tui/console.py` — only supported UI; `main()` at `:1903`
- `src/grade_tui/database/connection.py` — connection, `transaction()`, all migrations, `get_db()`/`close_db()`
- `src/grade_tui/database/schema.sql` — base schema and every `CHECK` constraint
- `src/grade_tui/database/models.py` — frozen dataclasses; `StudentGradeSummary.with_total` = the total-score formula
- `src/grade_tui/services/grade.py` — interactions, assignments, exams, attendance, weights, semester-lock gate
- `src/grade_tui/services/export.py` — multi-sheet Excel export with live formulas; `initialize_default_data()` seeds teacher/class/weights (`interaction 10 / assignment 30 / midterm 30 / final 30`)
- `src/grade_tui/services/email_service.py` — templates, SMTP creds from `NCNU_SMTP_USER`/`NCNU_SMTP_PASS`, versioned send log
- `pyproject.toml` — deps, `grade-tui = "grade_tui.console:main"`, black/ruff/pytest config
- `run.sh` — canonical launcher (auto-initializes the DB)
- `papergrade-web/lib/repository/provider.ts` — runtime adapter selection and transaction semantics
- `papergrade-web/lib/http.ts`, `lib/domain/errors.ts` — API envelope and error vocabulary
- `scripts/papergrade_tokens.py` ↔ `papergrade-demo/app.js` — token algorithm parity
- `.env` — SMTP credentials (git-ignored, never commit)

## Runtime/Tooling Preferences

- **Python ≥ 3.10** (venv in `.venv/`, verified on 3.12). `uv` for env + installs (`uv venv`, `uv pip install -e ".[dev]"`); `requirements.txt` mirrors runtime deps only (`openpyxl`, `rich`, `rapidfuzz`).
- **SQLite** is the Python system's only datastore; `sqlite3` stdlib, no ORM. `":memory:"` is a supported `DatabaseConnection` path for tests.
- **Node ≥ 20.9 with npm** for `papergrade-web` (Next.js 16.2, React 19.2, TypeScript 5.9, vitest 4). `papergrade-demo` is deprecated — it needs **no** Node/npm and is no longer served (its `serve.py`/`http.server` workflow is retired; use the web app).
- `papergrade-web` is a **separate npm project**; never run npm from the repo root.
- **CI: GitHub Actions** (`.github/workflows/ci.yml`), six jobs: `python` (pytest, hard), `python-lint` (ruff/black, **advisory** via `continue-on-error` until the dirty baseline is cleaned), `web` (typecheck + vitest + `next build`, Node 22, hard), `postgres-integration` (`db:migrate` + `db:verify` on a fresh `postgres:17` service), `token-parity` (`node --check papergrade-demo/app.js` + pinned-vector pytest), `ui-smoke` (Playwright, 22 route×identity checks on a production build with demo+ephemeral env, zero secrets). No pre-commit, no Makefile.
- `black`/`ruff` are installed in `.venv` but the tree is **not** currently clean (`ruff check src tests scripts` → 147 findings; `black --check` → 26 files would reformat). Do not mass-reformat files you are editing; keep diffs surgical.

## Testing & QA

- **Python: pytest**, `testpaths = ["tests"]`, so `python -m pytest` collects only `tests/`. The root-level `test_all_features.py`, `test_manual.py`, `test_week_manual.py` are manual scripts, not collected.
- Coverage is on by default via `addopts = "--cov=grade_tui --cov-report=term-missing --cov-report=html"`; use `--no-cov` for fast loops.
- Test naming: files `test_*.py`, classes `Test*`, functions `test_*`. Docstrings in Chinese.
- **DB fixture pattern**: build a `DatabaseConnection` on `tempfile.NamedTemporaryFile(suffix=".db")` (see `temp_db` in `tests/test_console.py:12`) or on `":memory:"` (`tests/test_attendance.py:16`), call `initialize_schema()`, seed `users`/`classes`/`students`/`class_students`, then `db.close()` + unlink.
- **Console tests never touch the real DB**: patch the singleton — `with patch('grade_tui.console.get_db', return_value=temp_db)` (and `patch('grade_tui.console.close_db')` when exercising `main()`).
- CLI smoke tests are hermetic: copy `src/` into `tmp_path`, build a fresh DB, drive the console through a piped `input` script (`tests/test_cli_smoke.py`, `tests/test_console_cli_smoke.py`).
- **Web: vitest** (`vitest.config.ts`, `environment: "node"`, `clearMocks: true`, excludes `e2e/`), tests in `papergrade-web/tests/*.test.ts`. Run `npm test`; `npm run test:watch` for watch mode. Postgres-backed tests use `@electric-sql/pglite`.
- **UI smoke: Playwright** (`papergrade-web/e2e/ui-smoke.spec.ts`, `playwright.config.ts`): `npm run test:e2e` builds + starts the app (port 3100, `PAPERGRADE_AUTH_MODE=demo` + `PAPERGRADE_ALLOW_DEMO_AUTH=1` + `PAPERGRADE_ALLOW_EPHEMERAL=1`) and asserts every route × demo identity returns <400 with no console errors. Visual drift is NOT covered — use `node papergrade-web/scripts/ui-baseline.mjs --out ../output/ui-<tag>` (git-ignored `output/`) and diff screenshots by hand.
- Baseline as of 2026-10-09: `python -m pytest -q --no-cov` → **184 passed**; `npm test` → **107 passed / 18 files**; `npm run typecheck` → clean; `npm run test:e2e` → **22 passed**.
- Tests must not read `data/grades.db` — it holds real student PII. Build fixtures instead.

## Do Not Touch

- `data/grades.db*` (real student data + timestamped backups), `output/` (exports, email previews, sent log), `.env` (SMTP credentials), `papergrade-demo/*_LA_*.pdf`, `papergrade-demo/papergrade-session_*.json`, `papergrade-demo/*學習單*.pdf` — all git-ignored PII/secrets.
- `htmlcov/`, `.coverage`, `.pytest_cache/`, `papergrade-web/.next/`, `tsconfig.tsbuildinfo`, `uv.lock`, `*.egg-info/` — generated.
- `migrations/*.sql` — historical provenance; the runtime migrator does not read them.
- `papergrade-web/lib/` was previously hidden by the root `.gitignore` rule `lib/`; the negation `!papergrade-web/lib/` now tracks it (34 files). Normal git rules apply.
- `src/grade_tui/app.py` no longer exists; `python -m grade_tui.app` exits 1. `CONSOLE_README.md` and `scripts/test_features.py` still reference it as a legacy shim — treat those references as stale, not as a supported entrypoint.

