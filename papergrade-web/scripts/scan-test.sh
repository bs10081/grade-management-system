#!/usr/bin/env bash
# 掃描測試環境（scan-test）部署：用**目前程式碼** build 的 web image，連到
# `papergrade_test`（正式 DB 的副本，含線性代數已綁定的實體 QR token），
# 以 demo 身分在 tailscale :8443 提供 HTTPS（相機需要 HTTPS）。
#
#   ./scripts/scan-test.sh            # build + (重新)部署
#
# 首次會把正式 DB clone 成 papergrade_test 並注入 demo 助教／老師身分；
# 之後重跑只重建 image 與容器，DB 副本沿用（要重新抓正式資料就 DROP 它）。
# 正式站（:3200 → /）與正式 DB 完全不受影響。
set -euo pipefail
cd "$(dirname "$0")/.."

DB=papergrade-database-1
IMG=papergrade-web
CLASS2=legacy-a36a2864b6e2-class-2

# shellcheck disable=SC1091
set -a; . ./.env; set +a

# 1) 副本 DB（僅首次 clone）＋ demo 可映射身分（冪等）。
if ! docker exec "$DB" psql -U papergrade -d postgres -tAc "select 1 from pg_database where datname='papergrade_test'" | grep -q 1; then
  echo "▸ clone 正式 DB → papergrade_test"
  docker exec "$DB" psql -U papergrade -d postgres -c "CREATE DATABASE papergrade_test OWNER papergrade;"
  docker exec "$DB" pg_dump -U papergrade --no-owner --no-privileges papergrade | docker exec -i "$DB" psql -U papergrade -d papergrade_test -q
fi
docker exec "$DB" psql -U papergrade -d papergrade_test -c "
INSERT INTO app_users (id, display_name, default_role) VALUES
  ('user-ta','助教明哲','assistant'),('user-teacher','簡老師','teacher')
ON CONFLICT (id) DO NOTHING;
INSERT INTO course_memberships (course_id, user_id, role) VALUES
  ('$CLASS2','user-ta','assistant'),('$CLASS2','user-teacher','teacher')
ON CONFLICT DO NOTHING;" >/dev/null

# 2) 用目前程式碼重建 image。
echo "▸ docker compose build web"
docker compose build web >/dev/null

# 3) 重新部署 scan-test 容器（loopback 3101；tailscale :8443 已指向它）。
echo "▸ redeploy papergrade-scan-test"
docker rm -f papergrade-scan-test >/dev/null 2>&1 || true
docker run -d --name papergrade-scan-test --restart unless-stopped \
  --network papergrade_default -p 127.0.0.1:3101:3100 \
  -e DATABASE_URL="postgresql://papergrade:${PAPERGRADE_DB_PASSWORD}@database:5432/papergrade_test" \
  -e PAPERGRADE_REPOSITORY=postgres \
  -e PAPERGRADE_TOKEN_ENCRYPTION_KEY="${PAPERGRADE_TOKEN_ENCRYPTION_KEY}" \
  -e PAPERGRADE_TOKEN_LOOKUP_KEY="${PAPERGRADE_TOKEN_LOOKUP_KEY}" \
  -e PAPERGRADE_AUTH_MODE=demo -e PAPERGRADE_ALLOW_DEMO_AUTH=1 \
  -e PAPERGRADE_ALLOWED_HOSTS="${PAPERGRADE_ALLOWED_HOSTS}" \
  -e PAPERGRADE_SESSION_SECRET="${PAPERGRADE_SESSION_SECRET}" \
  "$IMG" >/dev/null

echo "✓ scan-test 上線：https://regchiens-mac-mini.taild2b75.ts.net:8443/m/scan（demo 助教＝ssn_9Vz4bM2tQ6kF）"
