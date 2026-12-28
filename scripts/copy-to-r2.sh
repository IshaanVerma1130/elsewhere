#!/bin/sh
# Copies the storage volume's images and audio into the R2 bucket, under the
# same keys, then checks every size (docs/self-hosting.md §8, "Moving storage to R2").
#
#   scripts/copy-to-r2.sh --dry-run          # list what would be copied
#   scripts/copy-to-r2.sh                    # copy what is missing or a different size
#   scripts/copy-to-r2.sh --missing-only     # copy only what the bucket lacks, never overwrite
#
# Run on the VPS as root, with all four R2_* variables in $APP_DIR/.env.
# Flags go straight through to scripts/copy-storage-to-r2.mts. Order matters
# for a cutover: copy, deploy with the R2_* variables, then --missing-only
# once more to pick up what the old container wrote to the volume while the
# new one was already reading the bucket, and only then let the sweep run.
#
# The volume is mounted read-only: this only ever reads it. The run image has
# no scripts/ or tsx, so it is a throwaway Node container, as in sweep.sh.
set -u

APP_DIR=${APP_DIR:-/opt/audiobook}
STORAGE_VOLUME=${STORAGE_VOLUME:-audiobook_storage-data}

cd "$APP_DIR" || exit 1

env_get() {
  sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}

for var in R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET; do
  [ -n "$(env_get "$var")" ] || { echo "refusing to run: $var is not set in $APP_DIR/.env" >&2; exit 1; }
done
# Optional; --env-file hands it to the container, where the app's own config
# reader applies it. Checked here too so a typo fails before the image runs.
case "$(env_get R2_JURISDICTION)" in
  ""|eu) ;;
  *) echo "refusing to run: R2_JURISDICTION in $APP_DIR/.env must be empty or eu" >&2; exit 1 ;;
esac

docker run --rm --network host -v "$APP_DIR":/app -w /app --env-file "$APP_DIR/.env" \
  -v "$STORAGE_VOLUME":/data/storage:ro -e LOCAL_STORAGE_DIR=/data/storage \
  node:24-alpine sh -c 'npm ci --omit=dev --no-audit --no-fund >/dev/null && npx -y tsx@4.23.15 scripts/copy-storage-to-r2.mts "$@"' sh "$@"
status=$?
echo "copy exit=$status"
exit $status
