"""Rebuild the Store's search index (store_index.sql) in Gutendex's database.

refresh.sh runs this once when it starts and after every catalogue import,
so the index never lags the catalogue by more than one run. The SQL swaps
the new table in atomically; a failure here leaves the old index serving.
"""
import os
import sys
import time

import psycopg2

SQL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "store_index.sql")

started = time.time()
try:
    conn = psycopg2.connect(
        host=os.environ["DATABASE_HOST"],
        port=os.environ["DATABASE_PORT"],
        dbname=os.environ["DATABASE_NAME"],
        user=os.environ["DATABASE_USER"],
        password=os.environ["DATABASE_PASSWORD"],
    )
    # The file manages its own transaction around the swap.
    conn.autocommit = True
    with open(SQL) as f, conn.cursor() as cur:
        cur.execute(f.read())
        cur.execute("SELECT count(*) FROM store_book")
        books = cur.fetchone()[0]
    conn.close()
except Exception as err:  # noqa: BLE001 - any failure: report, keep the old index
    print(f"store index: build failed: {err}", flush=True)
    sys.exit(1)
print(f"store index: {books} books in {time.time() - started:.0f}s", flush=True)
