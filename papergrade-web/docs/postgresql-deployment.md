# PostgreSQL deployment baseline

This deployment mode replaces the process-wide demo repository with a PostgreSQL-backed transaction boundary. It is suitable for persistence and integration testing, but external access must remain disabled until institutional authentication and rate limiting are configured.

## Security keys

Generate two independent 32-byte keys and keep them in the deployment secret manager:

```bash
openssl rand -base64 32
openssl rand -base64 32
```

- `PAPERGRADE_TOKEN_ENCRYPTION_KEY` encrypts raw printable tokens with AES-256-GCM.
- `PAPERGRADE_TOKEN_LOOKUP_KEY` produces deterministic HMAC-SHA-256 lookup hashes.
- `PAPERGRADE_SESSION_SECRET` protects OIDC flow state and server-side session tokens; generate it independently with the same command.
- Rotating either key requires an explicit migration. Losing the encryption key makes existing printable tokens unrecoverable.

## Local PostgreSQL deployment

```bash
cp .env.example .env
# Fill PAPERGRADE_DB_PASSWORD and both token keys in .env.
docker compose up -d database
docker compose run --rm migrate
docker compose --profile demo-seed run --rm seed-demo
docker compose up -d web
curl --fail http://127.0.0.1:3000/api/health/ready
```

`npm start` 綁 3100（`package.json:8` 的 `next start -p 3100`），Compose 把它映射到
`${PAPERGRADE_PORT:-3000}`。本機 3000 已被其他容器佔走時，在 `.env` 設
`PAPERGRADE_PORT=3200` 並以 `http://127.0.0.1:3200` 驗證。

The demo seed command is protected by `PAPERGRADE_ALLOW_DEMO_SEED=1` and is placed behind a Compose profile. Never run it against a real student database. A local isolated demo additionally requires `PAPERGRADE_AUTH_MODE=demo` and `PAPERGRADE_ALLOW_DEMO_AUTH=1`; production rejects this combination unless the explicit override is present.


## 帳號密碼登入（`PAPERGRADE_AUTH_MODE=local`）

系內還沒有 OIDC IdP 時走這條路：學生以 `student_id` 登入，助教／老師以
`app_users.username` 登入，兩者共用 `web_sessions` 的伺服器端 opaque token。

```bash
PAPERGRADE_AUTH_MODE=local
PAPERGRADE_BASE_URL=https://papergrade.example.edu/   # 正式環境要 HTTPS；只有 loopback 允許 http
PAPERGRADE_SESSION_SECRET=<openssl rand -base64 32>
PAPERGRADE_SESSION_HOURS=8                            # 1–24，預設 8
```

憑證存在 `user_credentials`：scrypt（N=16384、r=8、p=1、32 bytes），參數由
`db/migrations/0012_local_credentials.sql` 的 CHECK 鎖死，設定裡調不弱。

```bash
npm run auth:credentials -- --list
npm run auth:credentials -- --user user-ta --username ta-mingche --password '<pw>' --commit
npm run auth:credentials -- --student-id 113213001 --generate --commit
npm run auth:credentials -- --bootstrap-students --commit
```

全部預設 dry-run，要寫入必須給 `--commit`。`--generate`／`--bootstrap-students`
印出的初始密碼只出現在該次輸出，資料庫裡只有雜湊。

登入端點只接受同 origin 的 POST，帳號 5 次／分鐘、網路身分 60 次／分鐘，
且「帳號不存在」也會跑一次同成本 scrypt，因此回應時間無法用來枚舉帳號。
非 demo 模式下頁面依角色守門（`/ta`、`/m` 助教＋老師，`/teacher`、`/audit` 老師，
`/student` 學生，`/p/<token>` 需登入），`/api/demo/session` 一律 404。

### 本部署已建立的帳號（2026-10-06，正式名冊匯入後）

- 老師：`jennifer.yu`（余菁蓉）。帳號名稱規則為小寫英數字與 `.` `_` `-`，
  所以顯示名是「余菁蓉」、登入帳號是 `jennifer.yu`。
- 助教：`ta-webber`（李柏緯）、`ta-115213516`（簡齊君）。助教身分來自名冊
  `students.notes` 含「助教」；兩人都只列在线性代數的 `course_memberships`
  （`role='assistant'`）。他們同時保留自己的學生帳號（學號登入）。
- 學生：91 位，登入帳號＝學號；初始密碼由 `--bootstrap-students` 產生並离线交付，
  資料庫只存 scrypt 雜湊。
- 匯入來源 `data/grades.db`（sha256 `a36a2864…`）記錄在 `legacy_migration_runs`，
  逐生總成績核對 101 筆配對、0 不一致。
- 匯入同時建立 780 份紙本（每位學生 × 每個評量）的 token；**列印講義要用正式庫裡的
  token**，`scripts/generate_la_worksheet.py` 自行產生的 token 與正式庫無關。


## 多入口存取（Tailscale、LAN、學校 domain）

站內導向與 session cookie 以「這次請求的 Host」為基準（`lib/auth/config.ts:requestOrigin`），
不是寫死的 `PAPERGRADE_BASE_URL`：從 `http://100.66.38.77:3200/` 進去，導向就留在這個 host。

- `PAPERGRADE_ALLOWED_HOSTS`：逗號分隔白名單，寫 host 即可（port 不拘）。預設只有
  `localhost`、`127.0.0.1`、`::1`；Tailscale IP、MagicDNS 名稱（`host.<tailnet>.ts.net`）、
  LAN IP、domain 都要明確列進去，不在清單內一律 400 `INVALID_HOST`。
  白名單是**必須**的：request-derived origin 意味著 `Host` 是客戶端可控輸入，
  沒有白名單就是 host-header／cache-poisoning 與連結注入的攻擊面。
- CSRF：登入與登出只接受「Origin 等於這次請求自己的 origin」，跨站 403；
  沒有 Origin 的請求（curl、維運腳本）照樣可用。
- Cookie 的 `Secure` 跟著請求協定：https 入口自動加密，http（Tailscale）可用，
  同一個部署同時支援兩者。
- `PAPERGRADE_BASE_URL` 只在 `oidc` 模式必要（`redirect_uri` 必須與 IdP 註冊值精確相符），
  以及列印 QR 網址時作為對外固定網址；`local` 模式不再要求它。
- 走學校 ingress 時在前面終止 TLS，並設定 `PAPERGRADE_TRUST_PROXY=1`，
  此時 host／proto 取自 `X-Forwarded-Host`／`X-Forwarded-Proto`，限流也才看得到真實來源 IP。
  直連（`PAPERGRADE_TRUST_PROXY=0`）時所有使用者共用同一個網路限流 bucket，
  因此登入的網路限定為 120 次／分鐘，擋字典攻擊靠的是帳號限 5 次／分鐘。

## OIDC identity binding

Configure an institutional OIDC client for Authorization Code flow and register this exact callback:

```text
https://<papergrade-host>/api/auth/callback
```

Set `PAPERGRADE_AUTH_MODE=oidc`, the issuer/client values, HTTPS `PAPERGRADE_BASE_URL`, and `PAPERGRADE_SESSION_SECRET`. PaperGrade uses PKCE S256, state, nonce, a five-minute encrypted flow cookie, a hashed server-side session token, SameSite/HttpOnly/Secure cookies, and deny-by-default identity mapping.

After obtaining a user's stable OIDC `sub`, bind it explicitly rather than auto-linking by email:

```bash
npm run auth:bind -- user-teacher '<issuer-subject>'
```

An authenticated but unbound identity is denied and cannot infer a PaperGrade user. Logout revokes the server-side row before deleting the browser cookie.

## Transaction model

Each PostgreSQL request uses one checked-out `pg` client for `BEGIN`, all reads, domain mutation, persistence, and `COMMIT`. Writes run at `SERIALIZABLE` isolation and take a transaction-scoped advisory lock before loading the domain snapshot. This deliberately favors correctness over throughput: grade, idempotency, audit, assessment, and generated paper rows either all commit or all roll back.

Course governance, grade-change review, attendance, makeup creation, and assessment publication use the same boundary. Course policy updates have an optimistic `policy_version`; pending requests preserve the source grade version; publication requires the exact preview checksum plus `publication_version`; approval rechecks the grade version and either applies the grade plus audit atomically or marks the request superseded.

The next scale step is to replace the global write lock and full snapshot with aggregate-specific SQL repositories while preserving the same domain tests, optimistic version predicates, idempotency unique key, and append-only audit transaction.

Token resolve, grade writes, template operations, OIDC login, discrepancy reports, and paper lifecycle endpoints also use server-side fixed-window rate limits. PostgreSQL counters are updated atomically; network identity is accepted from `X-Forwarded-For` only when proxy trust is explicitly enabled.

## Required operational gates

- Run `npm run db:migrate` before starting a new application release.
- Run `npm run db:verify` after migration and restore drills.
- Back up the PostgreSQL volume and secret-manager key versions together.
- Terminate TLS at the ingress and set a restricted `DATABASE_URL` account.
- Confirm `/api/demo/session` returns 404 in OIDC and local mode before exposing the service.
- Monitor `/api/health/live` for process liveness and `/api/health/ready` for repository readiness.
- Set `PAPERGRADE_TRUST_PROXY=1` only when the ingress overwrites (rather than appends untrusted client input to) `X-Forwarded-For`; otherwise network rate limits deliberately use one shared direct bucket.

## Legacy SQLite import gate

Never point an unreviewed SQLite file directly at production. Generate and inspect the read-only plan first:

```bash
npm run legacy:export -- \
  --source ../data/grades.db \
  --output /secure/migration/legacy-plan.json \
  --report /secure/migration/legacy-report.json \
  --strict
npm run legacy:import -- --plan /secure/migration/legacy-plan.json
```

After backing up PostgreSQL, reviewing warnings, and applying all schema migrations, enable the one-command process gate only for the import invocation:

```bash
PAPERGRADE_ALLOW_LEGACY_IMPORT=1 \
npm run legacy:import -- --plan /secure/migration/legacy-plan.json --apply
```

Apply mode requires `DATABASE_URL`, `PAPERGRADE_TOKEN_ENCRYPTION_KEY`, and `PAPERGRADE_TOKEN_LOOKUP_KEY`. It runs one SERIALIZABLE transaction with an advisory lock, creates new random paper tokens only inside the importer, verifies scoped target counts and every student's legacy total, writes a `legacy_migration_runs` receipt, and commits only when all checks pass. A prior source SHA-256, plan checksum, target course ID, or student-number conflict is a hard failure; the runner never merges or overwrites silently.

## Backup and restore drill

Create a restricted custom-format backup and checksum manifest. The manifest records only a key version label, never key material:

```bash
PAPERGRADE_TOKEN_KEY_VERSION=2026-q3 npm run backup:db -- /secure/backups/papergrade
```

Restore only into a disposable drill database. The script refuses to run without an explicit destructive-operation flag, rejects a target equal to the source URL, verifies the checksum, restores with `--clean`, and runs `db:verify`:

```bash
PAPERGRADE_RESTORE_DATABASE_URL='postgres://.../papergrade_restore_drill' \
PAPERGRADE_ALLOW_RESTORE_DRILL=1 \
npm run restore:drill -- /secure/backups/papergrade/papergrade-YYYYMMDDTHHMMSSZ.dump
```

The encrypted paper tokens are useful only with the corresponding encryption and lookup key versions. A successful SQL restore without the secret-manager versions is not a successful PaperGrade recovery. Record the drill date, recovery time, row-count comparison, key versions, and operator sign-off outside the database being tested.
