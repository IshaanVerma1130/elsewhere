#!/bin/sh
# Deploys one commit of the app: migrate if the database needs it, put the
# commit's image in place, and roll back to the previous commit if the new
# one never answers /api/health. With the compose `replica` profile on (the
# VPS, the Pi) there are three app containers and they are replaced one at a
# time, so two are always answering.
#
#   scripts/deploy.sh <source> <app-sha> [<tooling-sha>]
#
# The app and the deploy tooling are separate versions. /opt/audiobook is
# checked out at <tooling-sha> (default: <app-sha>), so docker-compose.yml,
# this script and the watchdog are always the current ones; the app commit
# only supplies the image and its migrations. Deploying an old release
# (v0.3.0, say) then still gets two containers, a rolling swap and a pulled
# image, where running that release's own copy of this script would build
# on the box and replace one container.
#
# <source> is anything `git fetch` accepts: a checkout path (the Pi's
# self-hosted runner passes its workspace) or a remote name (the VPS
# passes `origin`, via deploy/vps/audiobook-deploy). The deployment lives
# in /opt/audiobook (docs/self-hosting.md §8); its .env is untracked and ignored, so the
# reset below never touches it.
set -eu

SRC=$1
SHA=$2
TOOLS=${3:-$SHA}
APP_DIR=${APP_DIR:-/opt/audiobook}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:3000/api/health}
HEALTH_URL2=${HEALTH_URL2:-http://127.0.0.1:3001/api/health}
HEALTH_URL3=${HEALTH_URL3:-http://127.0.0.1:3002/api/health}
BACKUP_DIR=${BACKUP_DIR:-$HOME/backups}
PG_CONTAINER=${PG_CONTAINER:-audiobook-postgres}

cd "$APP_DIR"
mkdir -p "$BACKUP_DIR"

# Not `. ./.env`: a value with a space or a < in it (FEEDBACK_FROM is
# "Name <address>") is a syntax error to the shell, and compose reads it
# happily.
env_get() {
  sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'
}
PG_USER=$(env_get POSTGRES_USER); PG_USER=${PG_USER:-postgres}
PG_DB=$(env_get POSTGRES_DB); PG_DB=${PG_DB:-audiobook}
PG_PASSWORD=$(env_get POSTGRES_PASSWORD)

# Each deploy retags audiobook-app and leaves the previous image untagged,
# plus build cache. Without this they pile up: the cache once filled the
# Pi's card to 99% (101 GB), and the storage guard then refused every
# cloud upload as "server full". Runs however the script ends, because a
# failed build leaves the most behind. Dangling images only, never a
# tagged one or a volume.
#
# The cache is pruned by age, not size. On the containerd image store
# (Docker 29's default) `builder du` reports each entry as a few KB, so a
# size cap such as --keep-storage never sees anything to cut: the VPS sat
# at ~10 GB of cache under a 4 GB cap. Layers this build used were touched
# minutes ago and stay for the next deploy's cache hits; layers it left
# behind (superseded npm and build layers) are older and go.
cleanup() {
  docker image prune -f >/dev/null 2>&1 || true
  # Pulled images are tagged, so the prune above never takes them. Keep
  # the newest few (a rollback pulls the previous commit's, and the
  # registry keeps more); each is a few hundred MB.
  if [ -n "${APP_IMAGE:-}" ]; then
    docker images "$APP_IMAGE" --format '{{.Repository}}:{{.Tag}}' \
      | tail -n +$((${KEEP_IMAGES:-3} + 1)) | xargs -r docker rmi >/dev/null 2>&1 || true
  fi
  docker builder prune -f --filter "until=${BUILD_CACHE_MAX_AGE:-30m}" >/dev/null 2>&1 || true
}
trap 'cleanup; rm -rf "$WORK"' EXIT
WORK=$(mktemp -d)

# The files of app commit $1, for the steps that need its code rather than
# its image: migrations, and a build when there is no image to pull. The
# checkout holds the tooling commit, which can be a different one.
tree() {
  if [ ! -d "$WORK/$1" ]; then
    mkdir "$WORK/$1"
    git archive "$1" | tar -x -C "$WORK/$1"
  fi
  echo "$WORK/$1"
}

ARCH=$(uname -m)
case $ARCH in
  x86_64) ARCH=amd64 ;;
  aarch64) ARCH=arm64 ;;
esac

# Puts the image for commit $1 in place as audiobook-app, the name compose
# runs. With APP_IMAGE set (the deploy workflows) that is the image CI
# built for the commit (.github/workflows/image.yml), so nothing is built
# on the box that is serving readers. Without it, or when the registry has
# no image for the commit (a rollback to a commit deployed before images
# were built in CI), it is built here.
image() {
  if [ -n "${APP_IMAGE:-}" ]; then
    # A pull is tried a few times before giving up. One dropped connection
    # (the VPS once got "connection reset by peer" from ghcr.io's blob host)
    # made the deploy build the app on the box that serves readers: 12
    # minutes of every core, against the usual 75 seconds. Layers already
    # fetched are kept, so a retry only fetches what is missing.
    for wait in 0 ${PULL_RETRY_WAITS:-5 15}; do
      sleep "$wait"
      if docker pull --quiet "$APP_IMAGE:$1-$ARCH" > /dev/null; then
        docker tag "$APP_IMAGE:$1-$ARCH" audiobook-app
        return 0
      fi
    done
    echo "no $APP_IMAGE:$1-$ARCH to pull: building here" >&2
  fi
  build "$1"
}

# Builds the app image, once more without the cache if the first try
# fails. The age-based prune above can leave a cached layer damaged: after
# it, the VPS reused an `npm ci` layer missing lightningcss's native
# binary, and every deploy failed on the same cache hit until the cache
# was rebuilt. A real fault in the code fails both tries and stops the
# deploy as before.
#
# NEXT_PUBLIC_* is inlined at build time, so the box's value goes in as a
# build arg, as docker-compose.yml's build section passes it.
build() {
  src=$(tree "$1")
  dsn=$(env_get NEXT_PUBLIC_SENTRY_DSN)
  docker build --build-arg NEXT_PUBLIC_SENTRY_DSN="$dsn" -t audiobook-app "$src" && return 0
  echo "build failed: retrying without the build cache" >&2
  docker build --no-cache --build-arg NEXT_PUBLIC_SENTRY_DSN="$dsn" -t audiobook-app "$src"
}

# Copies this build's /_next/static files into $STATIC_DIR (unset on the
# Pi, where nothing serves them from disk), adding to what earlier builds
# left there. Caddy serves that directory ahead of the app (deploy/vps/
# Caddyfile), so a tab still running the previous build finds its chunks
# after the swap instead of a 404. Files are content-hashed, so builds
# never collide; cp stamps every file it writes with the time of this
# deploy, so the prune below drops only files no build has shipped in two
# weeks. A failure here must not fail the deploy: the app serves the same
# files itself, just without the old ones.
publish_static() {
  [ -n "${STATIC_DIR:-}" ] || return 0
  cid=$(docker create audiobook-app) || return 0
  tmp=$(mktemp -d)
  if docker cp "$cid:/app/.next/static/." "$tmp" >/dev/null 2>&1; then
    mkdir -p "$STATIC_DIR/_next/static"
    cp -R "$tmp"/. "$STATIC_DIR/_next/static/" \
      && find "$STATIC_DIR" -type f -mtime +${STATIC_KEEP_DAYS:-14} -delete
  fi
  docker rm "$cid" >/dev/null 2>&1 || true
  rm -rf "$tmp"
  return 0
}

# The app commit now running. Until the first deploy that wrote .deployed,
# the checkout itself was the deployed commit.
PREV=$(cat .deployed 2>/dev/null || git rev-parse HEAD)
git fetch --quiet "$SRC" "$SHA" "$TOOLS"
git reset --quiet --hard "$TOOLS"
echo "deploying $(git log --oneline -1 "$SHA") (was $(git rev-parse --short "$PREV"))"
[ "$TOOLS" = "$SHA" ] || echo "with the deploy tooling of $(git log --oneline -1 "$TOOLS")"

migrate() {
  # A dump first: migrations do not roll back on their own.
  docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -Fc "$PG_DB" \
    > "$BACKUP_DIR/audiobook-before-$(git rev-parse --short "$SHA").dump"
  # Same throwaway container as docs/self-hosting.md §8 step 2: the box has no Node. The
  # app commit's own migrations, from its own tree; as this user, so the
  # node_modules it leaves behind can be deleted with the tree.
  docker run --rm --network host -v "$(tree "$SHA")":/app -w /app \
    --user "$(id -u):$(id -g)" -e HOME=/tmp --env-file .env \
    -e DATABASE_URL="postgres://$PG_USER:$PG_PASSWORD@127.0.0.1:5432/$PG_DB" \
    node:24-alpine sh -c "npm ci --no-audit --no-fund >/dev/null && npm run db:migrate"
}

# A migration is due when drizzle/ changed going forward, and also when
# the database has never been migrated: a first deploy has PREV == the
# checkout it cloned, so the diff alone would leave an empty database
# without a schema. Going back to an older commit never migrates: schema
# changes are additive (RELEASES.md), so an older app ignores what it does
# not know, and its migrations are a subset of what has run.
needs_migrate() {
  if [ "$PREV" != "$SHA" ] && ! git merge-base --is-ancestor "$SHA" "$PREV" \
    && ! git diff --quiet "$PREV" "$SHA" -- drizzle; then
    return 0
  fi
  applied=$(docker exec "$PG_CONTAINER" psql -U "$PG_USER" \
    -d "$PG_DB" -tAc "select to_regclass('drizzle.__drizzle_migrations')" \
    2>/dev/null || true)
  [ -z "$applied" ]
}

healthy() {
  i=0
  while [ $i -lt 30 ]; do
    if curl -fs -o /dev/null "${1:-$HEALTH_URL}"; then return 0; fi
    i=$((i + 1))
    sleep 2
  done
  return 1
}

# Whether the compose file, with this box's COMPOSE_PROFILES, defines the
# service $1 (app2, app3: the copies of the app).
service_enabled() {
  docker compose config --services 2>/dev/null | grep -qx "$1"
}

# Replaces the app containers with the freshly built image, one at a time.
# `up -d` stops the old container (it finishes the requests it has, up to
# stop_grace_period) and starts the new one; meanwhile Caddy sends
# everything to the other, which still runs the previous build.
#
# The first container must answer before the second is touched, so a build
# that cannot start never takes both down. Then a pause: Caddy learns a
# container is back from its next health probe (every 5s), and stopping
# the second before that would leave it with nothing it believes is up.
roll() {
  # A commit whose compose file has no app2 (an older one, or a box with
  # the profile off) must not leave a container from a newer deploy
  # running beside it, still on Caddy's list.
  service_enabled app2 || docker rm -f audiobook-app2 >/dev/null 2>&1 || true
  service_enabled app3 || docker rm -f audiobook-app3 >/dev/null 2>&1 || true
  docker compose up -d app
  healthy "$HEALTH_URL" || return 1
  service_enabled app2 || return 0
  sleep "${ROLL_SETTLE:-12}"
  docker compose up -d app2
  healthy "$HEALTH_URL2" || return 1
  service_enabled app3 || return 0
  sleep "${ROLL_SETTLE:-12}"
  docker compose up -d app3
  healthy "$HEALTH_URL3"
}

# The database has to be up before it can be asked anything. Over TCP, not
# the socket: on a fresh volume the image first runs a temporary server that
# listens on the socket only, answers pg_isready, then shuts down and
# restarts - and a dump taken in that gap dies with "shutting down".
docker compose up -d postgres
i=0
until docker exec "$PG_CONTAINER" pg_isready -q -h 127.0.0.1 2>/dev/null; do
  i=$((i + 1))
  [ $i -lt 30 ] || { echo "postgres never became ready" >&2; exit 1; }
  sleep 2
done

if needs_migrate; then
  echo "migrating"
  migrate
fi

image "$SHA"
publish_static
if roll; then
  echo "$SHA" > .deployed
  echo "deployed $(git rev-parse --short "$SHA")"
  exit 0
fi

# The new build never became healthy. Put the previous commit back. A
# migration that already ran is NOT undone - the dump taken above is the
# way back if it has to be. With two containers the one that did not get
# replaced has kept serving the previous build throughout.
echo "health check failed: rolling back to $PREV" >&2
image "$PREV"
roll && echo "rolled back to $(git rev-parse --short "$PREV")" >&2
exit 1
