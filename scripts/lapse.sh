#!/bin/sh
# The nightly lapse job: mails accounts whose membership stopped (day 0, 7
# and 13), trims them to the Free limits 14 days after the first mail, and
# reminds yearly members 30 days before a renewal.
#
#   scripts/lapse.sh
#
# THIS DELETES BOOKS. It deletes only when LAPSE_CLEANUP_DRY_RUN=false is in
# .env, the exact string; anything else, including empty, is a dry run that
# mails the plan to ADMIN_EMAILS and changes nothing.
#
# Run from /etc/cron.d/audiobook as root, after the storage sweep. The run
# image has no scripts/ or tsx, so it is a throwaway Node container, set up
# exactly like scripts/sweep.sh; `tsx` is pinned for the same reason.
set -u

APP_DIR=${APP_DIR:-/opt/audiobook}
STORAGE_VOLUME=${STORAGE_VOLUME:-audiobook_storage-data}

cd "$APP_DIR" || exit 1

# One run at a time: a hand-run during the cron's, or a slow night running
# into the next, must not work the same accounts twice. The lock is held on
# fd 9 until this shell exits.
LOCK_FILE=${LAPSE_LOCK_FILE:-/run/lock/audiobook-lapse.lock}
exec 9>"$LOCK_FILE" || exit 1
if ! flock -n 9; then
  echo "lapse: another run holds $LOCK_FILE, nothing to do"
  exit 0
fi

env_get() {
  sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}
PG_USER=$(env_get POSTGRES_USER); PG_USER=${PG_USER:-postgres}
PG_DB=$(env_get POSTGRES_DB); PG_DB=${PG_DB:-audiobook}
PG_PASSWORD=$(env_get POSTGRES_PASSWORD)

# Where the files live: all four R2_* variables in .env mean the bucket (and
# outrank the volume, as in the app); none mean the storage volume. A partial
# set is a typo, and deleting from the wrong store loses files, so it refuses.
r2_set=0
for var in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  [ -n "$(env_get "$var")" ] && r2_set=$((r2_set + 1))
done
if [ "$r2_set" -ne 0 ] && [ "$r2_set" -ne 4 ]; then
  echo "refusing to run: R2 is partially configured in $APP_DIR/.env (set all four R2_* variables or none)" >&2
  exit 1
fi
# R2_JURISDICTION (optional) reaches the container through --env-file; a
# value other than empty or eu is refused here, before anything is deleted.
case "$(env_get R2_JURISDICTION)" in
  ""|eu) ;;
  *) echo "refusing to run: R2_JURISDICTION in $APP_DIR/.env must be empty or eu" >&2; exit 1 ;;
esac
if [ "$r2_set" -eq 4 ]; then
  STORAGE_ARGS=""
else
  STORAGE_ARGS="-v $STORAGE_VOLUME:/data/storage -e LOCAL_STORAGE_DIR=/data/storage"
fi

# What runs inside the container. Two installs, then the job:
#  - `npm ci` and the `npx tsx` download are the steps that touch the network,
#    and they flake (a lapse run once died here with exit 152 and no text).
#    Each is tried twice, 20 seconds apart.
#  - The job itself is the last line and `exec`s, so it starts at most once
#    and its exit status is the container's. A job that fails is never retried:
#    it deletes things.
# npm's own output is kept (errors and warnings) so a failure says why.
JOB='
try_twice() { "$@" && return 0; code=$?; echo "lapse: $* failed (exit $code), retrying once in 20s" >&2; sleep 20; "$@"; }
try_twice npm ci --omit=dev --no-audit --no-fund --prefer-offline --loglevel=warn || exit $?
try_twice npx -y tsx@4.23.15 --version || exit $?
exec npx -y tsx@4.23.15 scripts/lapse.mts
'

# Named, and not --rm, so a bad exit can be explained (OOM kill, daemon
# error) before the container is removed. The npm cache is a volume: a retry
# or the next night installs from disk instead of the registry, which is
# slow from this box. npm checks every tarball against the lockfile's
# integrity hash, so a damaged cache entry is refetched, never trusted.
NAME="audiobook-lapse-$$"
NPM_CACHE_VOLUME=${NPM_CACHE_VOLUME:-audiobook_npm-cache}

# STORAGE_ARGS is deliberately unquoted: it is a few words, none with spaces.
# shellcheck disable=SC2086
docker run --name "$NAME" --network host -v "$APP_DIR":/app -w /app --env-file "$APP_DIR/.env" \
  -v "$NPM_CACHE_VOLUME":/root/.npm \
  $STORAGE_ARGS \
  -e DATABASE_URL="postgres://$PG_USER:$PG_PASSWORD@127.0.0.1:5432/$PG_DB" \
  node:24-alpine sh -c "$JOB"
status=$?
echo "lapse exit=$status"
if [ "$status" -ne 0 ]; then
  # 137 is a kill (often the memory limit); 152 is 128+24, SIGXCPU.
  echo "lapse: container said: $(docker inspect -f 'oom_killed={{.State.OOMKilled}} exit={{.State.ExitCode}} error={{.State.Error}}' "$NAME" 2>&1)"
  free -m 2>/dev/null | sed -n 1,2p
  df -h "$APP_DIR" 2>/dev/null | tail -n 1
fi
docker rm -f "$NAME" >/dev/null 2>&1

# The container may have removed files as root; the app runs as `app` and must
# keep writing there. Either way: a run that died halfway may have left
# root-owned files behind. A bucket has nothing to chown.
if [ "$r2_set" -ne 4 ]; then
  docker compose exec -T -u root app chown -R app:app /data/storage
fi
exit $status
