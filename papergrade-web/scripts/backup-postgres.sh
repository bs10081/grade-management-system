#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
command -v pg_dump >/dev/null || { echo "pg_dump is required" >&2; exit 1; }
command -v shasum >/dev/null || { echo "shasum is required" >&2; exit 1; }

output_dir="${1:-backups}"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="${output_dir}/papergrade-${timestamp}.dump"
manifest_file="${backup_file}.manifest"

umask 077
mkdir -p "${output_dir}"
pg_dump --format=custom --compress=9 --no-owner --no-acl --file="${backup_file}" "${DATABASE_URL}"
checksum="$(shasum -a 256 "${backup_file}" | awk '{print $1}')"

{
  printf 'created_at=%s\n' "${timestamp}"
  printf 'backup_file=%s\n' "$(basename "${backup_file}")"
  printf 'sha256=%s\n' "${checksum}"
  printf 'token_key_version=%s\n' "${PAPERGRADE_TOKEN_KEY_VERSION:-unversioned}"
  printf 'format=postgres-custom\n'
} > "${manifest_file}"

echo "backup created: ${backup_file}"
echo "manifest created: ${manifest_file}"
