#!/bin/sh
# Nightly backup, off the box: the database, the book images, and .env.
#
#   scripts/backup.sh
#
# Run from /etc/cron.d/audiobook (deploy/vps/setup.sh installs it), as root,
# because the images sit in a docker volume only root can read. Settings
# come from /etc/audiobook-backup.env (root-only, never in the repo):
#
#   BACKUP_REMOTE=elsewhere-backup:      an rclone remote, ideally a crypt remote over R2/B2
#   BACKUP_PING_URL=https://hc-ping.com/<uuid>   optional dead-man's switch
#
# Where the images are: on the storage volume, or, once all four R2_* variables
# are in the app's .env, in the R2 bucket (the volume is then a frozen snapshot).
# The bucket is read through an rclone remote defined by environment variables,
# so the keys are never on a command line or in a log.
#
# Images go with `rclone copy`, which only uploads what is new and never
# deletes: an image cannot be recreated (the EPUB it came from is not kept)
# and a cloud-stored rendition can be, so renditions are not backed up.
# A backup that never leaves the box is not one, so with no BACKUP_REMOTE
# this fails instead of quietly keeping local copies.
set -eu

APP_DIR=${APP_DIR:-/opt/audiobook}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/audiobook}
PG_CONTAINER=${PG_CONTAINER:-audiobook-postgres}
STORAGE_VOLUME=${STORAGE_VOLUME:-audiobook_storage-data}
KEEP_DAYS=${KEEP_DAYS:-14}
REMOTE_KEEP_DAYS=${REMOTE_KEEP_DAYS:-30}

# shellcheck disable=SC1091
[ -f /etc/audiobook-backup.env ] && . /etc/audiobook-backup.env

ping_url() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL$1" || true
}

env_get() {
  sed -n "s/^$1=//p" "$APP_DIR/.env" | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}

finished=0
trap '[ "$finished" = 1 ] || { rm -f "$BACKUP_DIR"/*.partial; echo "backup FAILED" >&2; ping_url /fail; }' EXIT

[ -n "${BACKUP_REMOTE:-}" ] || { echo "BACKUP_REMOTE is not set in /etc/audiobook-backup.env" >&2; exit 2; }
PG_USER=$(env_get POSTGRES_USER); PG_USER=${PG_USER:-postgres}
PG_DB=$(env_get POSTGRES_DB); PG_DB=${PG_DB:-audiobook}

# R2: all four set means the bucket holds the images; a partial set is a typo,
# and backing up a stale volume as though it were current is the failure this
# refuses.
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

ping_url /start
mkdir -p "$BACKUP_DIR"
stamp=$(date +%F)
dump="$BACKUP_DIR/audiobook-$stamp.dump"

# Dump to a temp name and prove it reads back before it replaces anything:
# a truncated dump that overwrote last night's good one is the failure this
# order exists to prevent.
docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -Fc "$PG_DB" > "$dump.partial"
docker exec -i "$PG_CONTAINER" pg_restore --list < "$dump.partial" > /dev/null
mv "$dump.partial" "$dump"

rclone copyto "$dump" "${BACKUP_REMOTE}db/audiobook-$stamp.dump"
rclone delete "${BACKUP_REMOTE}db" --min-age "${REMOTE_KEEP_DAYS}d"

if [ "$r2_set" -eq 4 ]; then
  # Exit 3 is rclone's "directory not found": a bucket with no images yet.
  # Anything else (bad credentials, no network) must fail the backup.
  rc=0
  rclone copy "r2store:$(env_get R2_BUCKET)/images" "${BACKUP_REMOTE}images" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || exit "$rc"
else
  images=$(docker volume inspect -f '{{.Mountpoint}}' "$STORAGE_VOLUME")/images
  if [ -d "$images" ]; then
    rclone copy "$images" "${BACKUP_REMOTE}images"
  else
    echo "no images directory yet at $images"
  fi
fi

# .env holds ENCRYPTION_KEY, without which stored secrets are unreadable,
# and the OAuth and API keys. It goes off the box only through a crypt
# remote: unencrypted, a bucket leak is every secret at once.
name=${BACKUP_REMOTE%%:*}
if rclone listremotes --long | grep -q "^$name:[[:space:]]*crypt"; then
  rclone copyto "$APP_DIR/.env" "${BACKUP_REMOTE}config/env"
else
  echo "WARNING: $name is not a crypt remote; .env was NOT copied offsite" >&2
fi

find "$BACKUP_DIR" -name 'audiobook-*.dump' -mtime "+$KEEP_DAYS" -delete

finished=1
echo "backup ok: $dump ($(du -h "$dump" | cut -f1))"
ping_url ""
