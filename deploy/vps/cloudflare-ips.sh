#!/bin/sh
# Refreshes Cloudflare's published address ranges.
#
#   cloudflare-ips.sh              rewrite /etc/caddy/cloudflare-proxies.conf, reload Caddy
#   cloudflare-ips.sh --firewall   also let ONLY those ranges reach 80/443
#
# The ranges serve two purposes. Caddy trusts CF-Connecting-IP only from
# them, which is what makes the rate limiter see the reader and not the
# edge (docs/self-hosting.md §8). And with --firewall the origin answers nobody else, so
# the box cannot be found and hit directly around Cloudflare.
#
# Do not pass --firewall until DNS is proxied (orange cloud) and the site
# loads through Cloudflare: until then a direct visit is your only way in.
# Cloudflare changes these ranges rarely, so this runs monthly from cron.
set -eu

V4=$(curl -fsS https://www.cloudflare.com/ips-v4)
V6=$(curl -fsS https://www.cloudflare.com/ips-v6)
[ -n "$V4" ] && [ -n "$V6" ] || { echo "empty range list: refusing" >&2; exit 1; }

ranges=$(printf '%s\n%s\n' "$V4" "$V6" | tr '\n' ' ')
printf 'trusted_proxies static %s\n' "$ranges" > /etc/caddy/cloudflare-proxies.conf
if caddy validate --config /etc/caddy/Caddyfile > /dev/null 2>&1; then
  systemctl reload caddy
fi

[ "${1:-}" = --firewall ] || exit 0

# Rules for the previous run are tagged, so they can be replaced instead of
# piling up. ufw has no "replace", so delete by number from the bottom.
for n in $(ufw status numbered | sed -n '/cloudflare-edge/s/^\[ *\([0-9]*\)\].*/\1/p' | sort -rn); do
  ufw --force delete "$n" > /dev/null
done
for range in $V4 $V6; do
  ufw allow from "$range" to any port 80,443 proto tcp comment cloudflare-edge > /dev/null
done
# The open rules from the first setup are what this replaces.
ufw delete allow 80/tcp > /dev/null 2>&1 || true
ufw delete allow 443/tcp > /dev/null 2>&1 || true
echo "80/443 now reachable from Cloudflare only"
