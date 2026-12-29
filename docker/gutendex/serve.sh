#!/bin/sh
# The API. Migrates first, then serves immediately: the catalogue import
# is the other service's job, so searches return nothing (not an error)
# until it has run.
#
# Four workers, not two: the Store fans out several searches at once from
# each app container, and with two workers they queue behind each other
# (5-12 s per call, the Store's shelves stalled for minutes).
set -eu
python manage.py migrate --noinput
exec gunicorn gutendex.wsgi:application --bind 0.0.0.0:8000 --workers 4 --timeout 60
