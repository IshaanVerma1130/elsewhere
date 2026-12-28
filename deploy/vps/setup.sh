#!/bin/sh
# Brings a fresh Ubuntu 24.04 VPS (docs/self-hosting.md §8 "The box, once" step already
# done: docker, ufw, caddy, key-only ssh, repo cloned to /opt/audiobook) to
# production shape. Safe to run again: every step checks before it changes.
#
#   sudo DEPLOY_PUBKEY="ssh-ed25519 AAAA... ci" sh deploy/vps/setup.sh your-domain.com
#
# DEPLOY_PUBKEY is the public half of the key GitHub Actions deploys with.
# It is pinned to a forced command, so it can run deploy and nothing else.
#
# What it does NOT do, because only you can: put .env and the Cloudflare
# origin certificate on the box, and configure the rclone remote. It prints
# what is still missing at the end.
set -eu

DOMAIN=${1:?usage: setup.sh <domain>}
REPO_DIR=$(cd "$(dirname "$0")/../.." && pwd)
APP_DIR=/opt/audiobook
: "${DEPLOY_PUBKEY:?set DEPLOY_PUBKEY to the CI deploy key's public half}"
# Only the key itself ("ssh-ed25519 AAAA... comment"). A value copied from an
# existing authorized_keys line carries its command=...,restrict prefix, and
# writing that behind a second prefix made the line invalid: sshd then refused
# the CI key (every deploy failed "Permission denied (publickey)" after the
# 2026-11-05 re-run of this script).
DEPLOY_KEY=$(printf '%s\n' "$DEPLOY_PUBKEY" | grep -o 'ssh-[a-z0-9-]* [^ ]*\( .*\)\?' | head -n 1)
case $DEPLOY_KEY in ssh-*\ AAAA*) ;; *) echo "DEPLOY_PUBKEY holds no ssh public key" >&2; exit 1 ;; esac

say() { printf '\n== %s\n' "$1"; }

say "packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
# docker-buildx: without it docker falls back to the legacy builder, which
# keeps every build stage as an untagged image and caches far worse.
apt-get install -y -qq fail2ban rclone curl util-linux docker-buildx > /dev/null

say "swap (a Next build plus Postgres plus a Gutendex import must not meet the OOM killer)"
if [ -z "$(swapon --show --noheadings)" ]; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile > /dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
echo 'vm.swappiness=10' > /etc/sysctl.d/99-audiobook.conf
sysctl -q -p /etc/sysctl.d/99-audiobook.conf

say "docker: rotate logs (unrotated ones fill the disk); live-restore (a docker package upgrade must not stop the containers)"
want='{"live-restore":true,"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}'
have=$(cat /etc/docker/daemon.json 2>/dev/null | tr -d ' \n' || true)
if [ "$have" != "$want" ]; then
  printf '{\n  "live-restore": true,\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "3" }\n}\n' > /etc/docker/daemon.json
  systemctl restart docker
fi

say "caddy: come back after a crash (the package ships Restart=no)"
install -d /etc/systemd/system/caddy.service.d
printf '[Service]\nRestart=always\nRestartSec=2\n' > /etc/systemd/system/caddy.service.d/restart.conf
systemctl daemon-reload

say "fail2ban on ssh"
systemctl enable --now fail2ban > /dev/null 2>&1

say "unattended upgrades: reboot at 04:30 when a kernel update needs one"
cat > /etc/apt/apt.conf.d/52audiobook-reboot <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
EOF

say "deploy user"
id deploy > /dev/null 2>&1 || adduser --disabled-password --gecos "" deploy > /dev/null
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
# restrict = no pty, forwarding or agent. The forced command ignores whatever
# the client asks to run and treats it as the commit to deploy.
echo "command=\"/usr/local/bin/audiobook-deploy\",restrict $DEPLOY_KEY" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

# The checkout belongs to deploy, which fetches over SSH with the read-only
# deploy key root already holds for this repo.
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
if [ -f /root/.ssh/github_deploy ]; then
  install -m 600 -o deploy -g deploy /root/.ssh/github_deploy /home/deploy/.ssh/github_deploy
  printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' > /home/deploy/.ssh/config
  chown deploy:deploy /home/deploy/.ssh/config
  chmod 600 /home/deploy/.ssh/config
  grep -q '^github.com' /home/deploy/.ssh/known_hosts 2>/dev/null \
    || ssh-keyscan -t ed25519 github.com 2>/dev/null >> /home/deploy/.ssh/known_hosts
  chown deploy:deploy /home/deploy/.ssh/known_hosts
fi
chown -R deploy:deploy "$APP_DIR"
git config --system --add safe.directory "$APP_DIR"
install -d -m 750 -o deploy -g deploy /var/backups/audiobook
# Caddy serves build assets from here; deploy writes them (scripts/deploy.sh).
install -d -m 755 -o deploy -g caddy /srv/audiobook-static
install -m 755 "$REPO_DIR/deploy/vps/audiobook-deploy" /usr/local/bin/audiobook-deploy

# One lock for deploys and the watchdog. /var/lock is a tmpfs wiped at boot
# and root-owned, so the deploy user cannot create the file itself.
echo 'f /run/lock/audiobook-deploy.lock 0664 deploy deploy -' > /etc/tmpfiles.d/audiobook.conf
systemd-tmpfiles --create /etc/tmpfiles.d/audiobook.conf

say "cron: watchdog every minute, backup 03:00, sweep 03:30, lapse job 04:30, restore check Sunday 04:00, Cloudflare ranges monthly"
cat > /etc/cron.d/audiobook <<EOF
# Installed by deploy/vps/setup.sh. Times are the box's (Europe/Berlin).
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
* * * * *   root $APP_DIR/deploy/vps/watchdog.sh >> /var/log/audiobook-watchdog.log 2>&1
0 3 * * *   root $APP_DIR/scripts/backup.sh >> /var/log/audiobook-backup.log 2>&1
30 3 * * *  root $APP_DIR/scripts/sweep.sh >> /var/log/audiobook-sweep.log 2>&1
30 4 * * *  root $APP_DIR/scripts/lapse.sh >> /var/log/audiobook-lapse.log 2>&1
0 4 * * 0   root $APP_DIR/scripts/backup-verify.sh >> /var/log/audiobook-backup.log 2>&1
15 5 1 * *  root $APP_DIR/deploy/vps/cloudflare-ips.sh >> /var/log/audiobook-cloudflare.log 2>&1
EOF
chmod 644 /etc/cron.d/audiobook
# The glob takes in audiobook-lapse.log along with the other job logs.
cat > /etc/logrotate.d/audiobook <<'EOF'
/var/log/audiobook-*.log {
  monthly
  rotate 6
  compress
  missingok
  notifempty
}
EOF

say "Cloudflare ranges for Caddy"
sh "$REPO_DIR/deploy/vps/cloudflare-ips.sh"

say "Caddy"
if [ -f /etc/caddy/origin.pem ] && [ -f /etc/caddy/origin.key ]; then
  chown root:caddy /etc/caddy/origin.pem /etc/caddy/origin.key
  chmod 640 /etc/caddy/origin.pem /etc/caddy/origin.key
  sed "s/__DOMAIN__/$DOMAIN/g" "$REPO_DIR/deploy/vps/Caddyfile" > /etc/caddy/Caddyfile.new
  if caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile > /dev/null 2>&1; then
    mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile
    systemctl reload caddy
  else
    rm /etc/caddy/Caddyfile.new
    echo "Caddyfile did not validate: left the old one in place" >&2
  fi
else
  echo "no /etc/caddy/origin.pem and origin.key yet: Caddy left as it was"
fi

say "still missing"
[ -f "$APP_DIR/.env" ] || echo "- $APP_DIR/.env (copy it, mode 600, owner deploy)"
[ -f /etc/caddy/origin.pem ] || echo "- /etc/caddy/origin.pem and origin.key (Cloudflare origin certificate)"
[ -f /etc/audiobook-backup.env ] || echo "- /etc/audiobook-backup.env with BACKUP_REMOTE (docs/self-hosting.md §8, Backups)"
rclone listremotes 2> /dev/null | grep -q . || echo "- an rclone remote (rclone config)"

say "ports published beyond loopback"
ss -tlnH | awk '{print $4}' | grep -E ':(5432|3000)$' | grep -v '^127\.0\.0\.1:' \
  && echo "^ these must be 127.0.0.1 only: fix POSTGRES_PORT / APP_PORT in .env" || echo "none"
