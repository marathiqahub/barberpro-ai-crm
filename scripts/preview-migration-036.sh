#!/usr/bin/env bash
set -euo pipefail
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to a restored, isolated backup}"
if [[ -n "${DATABASE_URL:-}" && "$RESTORE_DATABASE_URL" == "$DATABASE_URL" ]]; then
  echo "Refusing preview unless RESTORE_DATABASE_URL is distinct from DATABASE_URL." >&2
  exit 2
fi
psql "$RESTORE_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/preview-migration-036.sql
