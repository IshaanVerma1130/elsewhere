#!/bin/sh
# Proves the OFFSITE backup restores: downloads the newest dump from
# BACKUP_REMOTE, restores it into a scratch database, and checks that it
# has the live database's tables and that every image (on the storage volume,
# or in the R2 bucket once all four R2_* variables are in the app's .env) is
# also offsite. A backup never restored is a hope, not a backup.
#
#   scripts/backup-verify.sh
#
# Weekly from /etc/cron.d/audiobook. Reads the same /etc/audiobook-backup.env
# as backup.sh; VERIFY_PING_URL is its own dead-man's switch, optional.
set -eu

APP_DIR=${APP_DIR:-/opt/audiobook}
PG_CONTAINER=${PG_CONTAINER:-audiobook-postgres}
STORAGE_VOLUME=${STORAGE_VOLUME:-audiobook_storage-data}
SCRATCH_DB=audiobook_restore_check

# shellcheck disable=SC1091
[ -f /etc/audiobook-backup.env ] && . /etc/audiobook-backup.env

ping_url() {
  [ -n "${VERIFY_PING_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$VERIFY_PING_URL$1" || true
}

env_get() {
  sed -n "s/^$1=//p" "$APP_DIR/.env" | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}

work=$(mktemp -d)
PG_USER=$(env_get POSTGRES_USER); PG_USER=${PG_USER:-postgres}
PG_DB=$(env_get POSTGRES_DB); PG_DB=${PG_DB:-audiobook}
psql_run() { docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -v ON_ERROR_STOP=1 -tA "$@"; }

finished=0
cleanup() {
  psql_run -d postgres -c "drop database if exists $SCRATCH_DB" > /dev/null 2>&1 || true
  rm -rf "$work"
  [ "$finished" = 1 ] || { echo "backup verify FAILED" >&2; ping_url /fail; }
}
trap cleanup EXIT

[ -n "${BACKUP_REMOTE:-}" ] || { echo "BACKUP_REMOTE is not set in /etc/audiobook-backup.env" >&2; exit 2; }

# Same rule as backup.sh: all four R2_* means the bucket holds the images,
# read through an rclone remote defined by environment variables so no key
# is on a command line; a partial set refuses.
r2_set=0
for var in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  [ -n "$(env_get "$var")" ] && r2_set=$((r2_set + 1))
done
if [ "$r2_set" -ne 0 ] && [ "$r2_set" -ne 4 ]; then
  echo "R2 is partially configured in $APP_DIR/.env (set all four R2_* variables or none)" >&2
  exit 2
fi
if [ "$r2_set" -eq 4 ]; then
  RCLONE_CONFIG_R2STORE_TYPE=s3
  RCLONE_CONFIG_R2STORE_PROVIDER=Cloudflare
  RCLONE_CONFIG_R2STORE_ACCESS_KEY_ID=$(env_get R2_ACCESS_KEY_ID)
  RCLONE_CONFIG_R2STORE_SECRET_ACCESS_KEY=$(env_get R2_SECRET_ACCESS_KEY)
  # An EU-jurisdiction bucket is only reachable on the .eu. host.
  r2_host_infix=""
  case "$(env_get R2_JURISDICTION)" in
    "") ;;
    eu) r2_host_infix=".eu" ;;
    *) echo "R2_JURISDICTION in $APP_DIR/.env must be empty or eu" >&2; exit 2 ;;
  esac
  RCLONE_CONFIG_R2STORE_ENDPOINT="https://$(env_get R2_ACCOUNT_ID)${r2_host_infix}.r2.cloudflarestorage.com"
  export RCLONE_CONFIG_R2STORE_TYPE RCLONE_CONFIG_R2STORE_PROVIDER RCLONE_CONFIG_R2STORE_ACCESS_KEY_ID \
    RCLONE_CONFIG_R2STORE_SECRET_ACCESS_KEY RCLONE_CONFIG_R2STORE_ENDPOINT
fi

latest=$(rclone lsf "${BACKUP_REMOTE}db" | sort | tail -n 1)
[ -n "$latest" ] || { echo "no dump offsite" >&2; exit 1; }
rclone copyto "${BACKUP_REMOTE}db/$latest" "$work/dump"

psql_run -d postgres -c "drop database if exists $SCRATCH_DB" > /dev/null
psql_run -d postgres -c "create database $SCRATCH_DB" > /dev/null
docker exec -i "$PG_CONTAINER" pg_restore -U "$PG_USER" -d "$SCRATCH_DB" --no-owner < "$work/dump"

count_tables() {
  psql_run -d "$1" -c "select count(*) from information_schema.tables where table_schema = 'public'"
}
live=$(count_tables "$PG_DB")
restored=$(count_tables "$SCRATCH_DB")
[ "$live" = "$restored" ] || { echo "table count differs: live $live, restored $restored" >&2; exit 1; }

if [ "$r2_set" -eq 4 ]; then
  # Exit 3 is rclone's "directory not found": a bucket with no images yet.
  rc=0
  rclone check "r2store:$(env_get R2_BUCKET)/images" "${BACKUP_REMOTE}images" --one-way --size-only || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || exit "$rc"
else
  images=$(docker volume inspect -f '{{.Mountpoint}}' "$STORAGE_VOLUME")/images
  if [ -d "$images" ]; then
    rclone check "$images" "${BACKUP_REMOTE}images" --one-way --size-only
  fi
fi

finished=1
echo "verify ok: $latest restored with $restored tables"
ping_url ""
