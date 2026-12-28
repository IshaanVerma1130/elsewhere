#!/bin/sh
# Keeps the catalogue current without re-importing all of it.
#
#   - First start (no marker): the full `updatecatalog` import, at once -
#     an empty catalogue is useless, so it does not wait for night. The
#     import takes over an hour and a deploy restarts this container, so a
#     start that finds a half-filled catalogue resumes with `refreshcatalog`
#     (only the books not yet in the database) instead of starting over.
#   - Then, at night only (REFRESH_HOUR, container time, default 03):
#     weekly, `refreshcatalog` imports books not yet in the database;
#     monthly, `refreshcatalog --counts` also refreshes download counts.
#
# Gutendex's commands catch their own exceptions and exit 0, so an exit
# status says little. A run counts only if the catalogue it left behind is
# plausibly complete, and only then is its marker written.
set -u
DIR=/app/catalog_files
FULL="$DIR/last-import"
NEW="$DIR/last-new"
COUNTS="$DIR/last-counts"
HOUR=${REFRESH_HOUR:-3}
DAY=$((24 * 3600))
# An hour's slack, so a weekly run at 03:05 is due again at 03:00 next week.
WEEK=$((7 * DAY - 3600))
MONTH=$((30 * DAY - 3600))

# The API service migrates the database; importing before that fails.
until python -c "import urllib.request as u; u.urlopen('http://gutendex:8000/', timeout=4)" 2>/dev/null; do
  echo "waiting for the gutendex service"
  sleep 5
done

# The Store reads its own index of the catalogue (store_index.sql). Built
# at every start, so a fresh box or a new index definition needs nothing
# by hand, then again after each import below.
index() { python /usr/local/bin/build_store_index.py || echo "store index: keeping the previous one"; }
index

complete() {
  python manage.py shell -c "
import sys
from books.models import Book
n = Book.objects.count()
print('books in catalog:', n)
sys.exit(0 if n > 1000 else 1)
"
}

count() { python manage.py shell -c "from books.models import Book; print(Book.objects.count())" 2>/dev/null | tail -1; }

since() { echo $(( $(date +%s) - $(cat "$1" 2>/dev/null || echo 0) )); }

while true; do
  if [ ! -f "$FULL" ]; then
    echo "full catalog import starting"
    started=$(date +%s)
    rm -rf "$DIR/tmp"
    if [ "$(count)" -gt 0 ]; then
      echo "resuming: importing the books not yet in the catalogue"
      python manage.py refreshcatalog
    else
      python manage.py updatecatalog
    fi
    if complete; then
      date +%s > "$FULL"
      date +%s > "$NEW"
      date +%s > "$COUNTS"
      echo "full catalog import finished in $(( $(date +%s) - started ))s"
      index
    else
      echo "full catalog import failed; retrying in an hour"
    fi
  elif [ "$(date +%H)" -eq "$HOUR" ] && [ "$(since "$NEW")" -ge "$WEEK" ]; then
    started=$(date +%s)
    if [ "$(since "$COUNTS")" -ge "$MONTH" ]; then
      echo "catalog refresh starting: new books and download counts"
      python manage.py refreshcatalog --counts && complete && date +%s > "$COUNTS" && date +%s > "$NEW" && index
    else
      echo "catalog refresh starting: new books"
      python manage.py refreshcatalog && complete && date +%s > "$NEW" && index
    fi
    echo "catalog refresh ended in $(( $(date +%s) - started ))s"
  fi
  sleep 3600
done
