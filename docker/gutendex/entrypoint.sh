#!/bin/sh
# Runs before every Gutendex process: make sure its database and role
# exist, and give it a SECRET_KEY. Gutendex uses no sessions or signed
# cookies, so a key that changes on restart breaks nothing.
set -eu
: "${SECRET_KEY:=$(python -c 'import secrets; print(secrets.token_urlsafe(50))')}"
export SECRET_KEY
python /usr/local/bin/bootstrap_db.py
exec "$@"
