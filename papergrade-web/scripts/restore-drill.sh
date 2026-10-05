#!/usr/bin/env bash
set -euo pipefail

: "${PAPERGRADE_RESTORE_DATABASE_URL:?PAPERGRADE_RESTORE_DATABASE_URL is required}"
if [[ "${PAPERGRADE_ALLOW_RESTORE_DRILL:-0}" != "1" ]]; then
  echo "Refusing destructive restore without PAPERGRADE_ALLOW_RESTORE_DRILL=1" >&2
  exit 1
fi
if [[ -n "${DATABASE_URL:-}" && "${DATABASE_URL}" == "${PAPERGRADE_RESTORE_DATABASE_URL}" ]]; then
  echo "Restore target must not equal the source DATABASE_URL" >&2
  exit 1
fi

backup_file="${1:?Usage: npm run restore:drill -- path/to/backup.dump}"
manifest_file="${backup_file}.manifest"
command -v pg_restore >/dev/null || { echo "pg_restore is required" >&2; exit 1; }
command -v shasum >/dev/null || { echo "shasum is required" >&2; exit 1; }
[[ -f "${backup_file}" ]] || { echo "Backup file not found: ${backup_file}" >&2; exit 1; }
[[ -f "${manifest_file}" ]] || { echo "Manifest file not found: ${manifest_file}" >&2; exit 1; }

expected="$(awk -F= '$1 == "sha256" { print $2 }' "${manifest_file}")"
actual="$(shasum -a 256 "${backup_file}" | awk '{print $1}')"
[[ -n "${expected}" && "${expected}" == "${actual}" ]] || {
  echo "Backup checksum mismatch" >&2
  exit 1
}

pg_restore --clean --if-exists --exit-on-error --no-owner --no-acl \
  --dbname="${PAPERGRADE_RESTORE_DATABASE_URL}" "${backup_file}"
DATABASE_URL="${PAPERGRADE_RESTORE_DATABASE_URL}" npm run db:verify
echo "restore drill passed: ${backup_file}"
