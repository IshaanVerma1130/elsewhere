# syntax=docker/dockerfile:1

# Gutendex (github.com/garethbjohnson/gutendex): a JSON API over the
# Project Gutenberg catalogue. It is built from ONE pinned commit, so a
# deploy never silently picks up whatever is on its main branch. Bump
# GUTENDEX_COMMIT on purpose, read the diff, rebuild.
FROM python:3.12-slim

ARG GUTENDEX_COMMIT=268b181ad0ba958ccd237043f6c1f50c3bf7aa30

# updatecatalog shells out to `tar fjvx` (needs bzip2) and `rsync`.
RUN apt-get update \
 && apt-get install -y --no-install-recommends bzip2 rsync \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --create-home --home-dir /home/app app

# A git ADD at a full commit sha fetches exactly that tree.
ADD --chown=app:app https://github.com/garethbjohnson/gutendex.git#${GUTENDEX_COMMIT} /app
WORKDIR /app

# `extra_ca` is for building behind a TLS-intercepting proxy only; with no
# secret passed (the VPS) the mount is simply absent.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export PIP_CERT=/run/secrets/extra_ca; fi; \
    pip install --no-cache-dir -r requirements.txt gunicorn==23.0.0

# Everything settings.py insists on having. The email settings are empty
# on purpose: with no ADMIN_EMAILS the import log is not mailed anywhere.
ENV DEBUG=false \
    ALLOWED_HOSTS=gutendex,localhost,127.0.0.1 \
    STATIC_ROOT=/app/static_root \
    MEDIA_ROOT=/app/media \
    EMAIL_HOST= EMAIL_HOST_ADDRESS= EMAIL_HOST_PASSWORD= EMAIL_HOST_USER= \
    PYTHONUNBUFFERED=1

COPY --chmod=755 bootstrap_db.py entrypoint.sh serve.sh refresh.sh build_store_index.py /usr/local/bin/
COPY --chmod=644 store_index.sql /usr/local/bin/
# Our incremental refresh, beside Gutendex's own commands (see refreshcatalog.py).
COPY --chown=app:app refreshcatalog.py /app/books/management/commands/refreshcatalog.py

# catalog_files holds the downloaded RDF archive and the import marker. It
# is a volume, created app-owned here so the non-root user can write it.
RUN mkdir -p /app/catalog_files /app/static_root /app/media \
 && chown app:app /app/catalog_files /app/static_root /app/media
VOLUME /app/catalog_files

USER app
EXPOSE 8000
ENTRYPOINT ["entrypoint.sh"]
CMD ["serve.sh"]
