#!/bin/sh
# Restarts the app when it stops answering, which `restart: unless-stopped`
# cannot do: docker restarts a container that EXITS, not one that is up and
# hung. Runs every minute from /etc/cron.d/audiobook.
#
# Three misses in a row (about three minutes) before it acts, so one slow
# request or a deploy's brief swap never causes a restart. Any HTTP answer
# counts as alive, 429 included: the limiter answering is the app working.
# Silent during a deploy, which owns the containers while it runs.
set -u

APP_DIR=${APP_DIR:-/opt/audiobook}
HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:3000/api/health}
HEALTH_URL2=${HEALTH_URL2:-http://127.0.0.1:3001/api/health}
HEALTH_URL3=${HEALTH_URL3:-http://127.0.0.1:3002/api/health}

# Opened read-only. With fs.protected_regular=2 (Ubuntu's default) root may
# not open a file it does not own with O_CREAT in a sticky directory, and
# the lock belongs to deploy (setup.sh), so `9>` failed with "Permission
# denied" every minute and the watchdog never ran. flock needs no write
# access, and tmpfiles.d creates the file at boot.
exec 9</var/lock/audiobook-deploy.lock
flock -n 9 || exit 0

# Nothing to watch until the first deploy has created the app container;
# before that every minute would log a failed restart.
docker inspect audiobook-app > /dev/null 2>&1 || exit 0

# One container hung is enough to hurt: Caddy only sets a container aside
# when it refuses connections or fails its probe, and half the requests
# would still go to a hung one. So each container keeps its own count.
check() {
  svc=$1
  url=$2
  state=/run/audiobook-watchdog.$svc.misses

  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$url" || true)
  case $code in
    000 | 5[0-9][0-9]) ;;
    *) rm -f "$state"; return 0 ;;
  esac

  misses=$(( $(cat "$state" 2>/dev/null || echo 0) + 1 ))
  echo "$misses" > "$state"
  [ "$misses" -ge 3 ] || return 0

  echo "$(date -Is) $svc health answered '$code' $misses times: restarting"
  cd "$APP_DIR" || exit 1
  # Postgres first: a 503 is the app saying the database is gone, and
  # restarting the app alone would only repeat it.
  docker compose up -d postgres
  docker compose restart "$svc"
  rm -f "$state"
}

check app "$HEALTH_URL"
docker inspect audiobook-app2 > /dev/null 2>&1 && check app2 "$HEALTH_URL2"
docker inspect audiobook-app3 > /dev/null 2>&1 && check app3 "$HEALTH_URL3"
exit 0
