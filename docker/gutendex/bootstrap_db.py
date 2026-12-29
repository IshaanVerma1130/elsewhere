"""Give Gutendex its own database and its own login role, if missing.

The compose Postgres creates only `audiobook` (and the test database) on
the first start of an EMPTY volume, so an existing deployment never runs
that init script again. This does the job on every start instead, and is
idempotent. Gutendex then connects as `gutendex`, which owns one database
and has no rights in the app's: a bug or compromise in Gutendex cannot
read book text.
"""
import os
import sys
import time

import psycopg2
from psycopg2 import sql


def env(name):
    value = os.environ.get(name)
    if not value:
        sys.exit(f"bootstrap_db: {name} is not set")
    return value


host, port = env("DATABASE_HOST"), env("DATABASE_PORT")
name, role, password = env("DATABASE_NAME"), env("DATABASE_USER"), env("DATABASE_PASSWORD")
admin_user, admin_password = env("POSTGRES_ADMIN_USER"), env("POSTGRES_ADMIN_PASSWORD")

conn = None
last = None
for _ in range(30):
    try:
        conn = psycopg2.connect(
            host=host, port=port, dbname="postgres",
            user=admin_user, password=admin_password,
        )
        break
    except psycopg2.OperationalError as err:
        last = err
        time.sleep(2)
if conn is None:
    sys.exit(f"bootstrap_db: postgres not reachable: {last}")

conn.autocommit = True  # CREATE DATABASE cannot run in a transaction
cur = conn.cursor()

cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,))
verb = "ALTER" if cur.fetchone() else "CREATE"
# Re-applied each start so a changed GUTENDEX_DB_PASSWORD takes effect.
cur.execute(
    sql.SQL(verb + " ROLE {} LOGIN PASSWORD {}").format(
        sql.Identifier(role), sql.Literal(password)
    )
)

cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,))
if not cur.fetchone():
    cur.execute(
        sql.SQL("CREATE DATABASE {} OWNER {}").format(
            sql.Identifier(name), sql.Identifier(role)
        )
    )
    print(f"bootstrap_db: created database {name}", flush=True)
conn.close()
