#!/usr/bin/env bash
# SENTINEL Aftersales Command — backup restore test.
#
# Restores a pg_dump custom-format backup into a TEMPORARY database, then proves it is usable:
#   1. pg_restore completes with --exit-on-error
#   2. every table's row count equals the row count stored in the dump
#   3. Prisma migration history is present
#   4. Row-Level Security is still enabled and forced on dealer-scoped tables
# The temporary database is dropped afterwards (set KEEP=1 to keep it for inspection).
#
# Usage:  DATABASE_URL=postgresql://user:pass@127.0.0.1:5432/foton_service scripts/restore-test.sh backups/foton-db-XXXX.dump
# The role in DATABASE_URL needs CREATEDB. The live database is only read, never modified.
set -euo pipefail

DUMP="${1:?usage: restore-test.sh <backup.dump>}"
[ -f "$DUMP" ] || { echo "Backup file not found: $DUMP" >&2; exit 2; }
: "${DATABASE_URL:?DATABASE_URL must be set (see server/.env)}"
BIN="${PG_BIN_DIR:+$PG_BIN_DIR/}"
TMPDB="${RESTORE_DB_NAME:-foton_restore_test_$(date +%s)}"

# Strip Prisma's ?schema= parameter and swap the database name.
BASE_URL="${DATABASE_URL%%\?*}"
SERVER_URL="${BASE_URL%/*}"
MAINT_URL="$SERVER_URL/postgres"
TMP_URL="$SERVER_URL/$TMPDB"

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    "${BIN}psql" "$MAINT_URL" -q -c "DROP DATABASE IF EXISTS \"$TMPDB\"" >/dev/null 2>&1 || true
  else
    echo "Kept restored database: $TMPDB"
  fi
}
trap cleanup EXIT

echo "== Restore test: $DUMP"
echo "   sha256: $(sha256sum "$DUMP" | cut -d' ' -f1)"
"${BIN}psql" "$MAINT_URL" -q -c "CREATE DATABASE \"$TMPDB\""
"${BIN}pg_restore" --no-owner --exit-on-error --dbname "$TMP_URL" "$DUMP"
echo "   pg_restore: OK"

# Row counts recorded in the dump (lines between COPY ... and \.)
EXPECTED="$("${BIN}pg_restore" --data-only -f - "$DUMP" | awk '
  /^COPY / { t=$2; gsub(/^public\./,"",t); gsub(/"/,"",t); n=0; inside=1; next }
  inside && /^\\\.$/ { print t, n; inside=0; next }
  inside { n++ }')"

FAIL=0; TABLES=0
while read -r table expected; do
  [ -z "$table" ] && continue
  actual="$(PGOPTIONS='-c app.bypass_rls=on' "${BIN}psql" "$TMP_URL" -tAc "SELECT count(*) FROM \"$table\"")"
  TABLES=$((TABLES+1))
  if [ "$actual" != "$expected" ]; then
    echo "   MISMATCH $table: dump=$expected restored=$actual"; FAIL=1
  fi
done <<< "$EXPECTED"
echo "   tables compared: $TABLES"

MIGRATIONS="$("${BIN}psql" "$TMP_URL" -tAc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL')"
echo "   migrations applied: $MIGRATIONS"
[ "$MIGRATIONS" -gt 0 ] || { echo "   FAIL: no migration history"; FAIL=1; }

FORCED="$("${BIN}psql" "$TMP_URL" -tAc "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relrowsecurity AND c.relforcerowsecurity")"
echo "   tables with forced RLS: $FORCED"
[ "$FORCED" -gt 0 ] || { echo "   FAIL: Row-Level Security missing after restore"; FAIL=1; }

# Without the system flag, a dealer-scoped table must return no rows (isolation still active).
LEAK="$("${BIN}psql" "$TMP_URL" -tAc 'SELECT count(*) FROM "service_jobs"')"
[ "$LEAK" = "0" ] || { echo "   FAIL: service_jobs readable without dealer scope ($LEAK rows)"; FAIL=1; }

if [ "$FAIL" = "0" ]; then
  echo "== RESULT: PASS — backup restored and verified ($(date -Iseconds))"
else
  echo "== RESULT: FAIL — do NOT rely on this backup"; exit 1
fi
