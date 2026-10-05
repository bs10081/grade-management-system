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
- Confirm `/api/demo/session` returns 404 in OIDC mode before exposing the service.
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
