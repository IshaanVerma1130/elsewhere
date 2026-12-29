# Self-hosting

`docker compose up -d` starts two containers: the app and its Postgres. Every setting
is optional and listed in [.env.example](../.env.example); copy it to `.env` to change
one, then run `docker compose up -d` again.

The server does little work, because books are opened and narrated in the browser. A
small computer or the cheapest virtual server is enough to run it. Building the image is the
heaviest step: allow about 4 GB of memory for that.

## Accounts

The first account made on a new server is the administrator, so make yours before
anyone else can reach the address. The administrator can also read `/logs`.

After that sign-up is closed. To let other people in, set `ALLOW_SIGNUP=true`, have them
create their accounts, and remove it again. Each account has its own books.

There is no email, so a forgotten password is reset on the server. This prints a new one:

```bash
docker compose exec app node scripts/reset-password.mjs you@example.com
```

## HTTPS

On `localhost` everything works. From any other device, browsers turn off much of what
narration needs unless the page is on HTTPS: voices run on one core instead of several,
the graphics card is unavailable, and models are downloaded again each time. So put a
reverse proxy in front.

With [Caddy](https://caddyserver.com) on the same machine, this is the whole
configuration, certificate included:

```
books.example.com {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {remote_host}
	}
}
```

Any proxy works if it passes on the `Host` header, sets `X-Forwarded-Proto` (sign-in
cookies are marked secure when it says `https`) and sets `X-Real-IP` (limits on sign-in
attempts are counted by it). A private network such as Tailscale, with its HTTPS
certificates, also works.

The app listens on this computer only. If the proxy is on another machine, set
`APP_PORT=3000`. Docker opens that port even if `ufw` blocks it.

## Where things are kept

| What | Where |
|---|---|
| Accounts, book text, notes, places | Postgres, the `postgres` volume |
| Covers and pictures, and audio moved to the server | The `storage` volume |
| Audio by default, and voice models | Each reader's browser |
| Logs | The `logs` volume, read at `/logs` |

Audio on the server may use whatever space the disk has, less a 2 GiB reserve.
`LIMIT_CLOUD_AUDIO_BYTES` caps each account and `LIMIT_DISK_FLOOR_BYTES` changes the
reserve. Files that nothing points to are cleared once a day.

## Updates

```bash
git pull
docker compose up -d --build
```

The database is brought up to date when the app starts. Take a backup first.

## Backups

Back up the database and the `storage` volume. The pictures in it cannot be made again,
because the original book files are not kept.

```bash
docker compose exec -T postgres pg_dump -U postgres -Fc audiobook > elsewhere.dump
docker compose exec -T app tar -C /data/storage -cf - . > elsewhere-storage.tar
```

To restore onto a new server, start only the database, load the dump, then start the app
and unpack the files:

```bash
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U postgres -d audiobook --clean --if-exists < elsewhere.dump
docker compose up -d
docker compose exec -T app tar -C /data/storage -xf - < elsewhere-storage.tar
```

Audio kept in a browser is not in these. Export it, or back it up from a book's Audio
Studio.

## The Store

The Store searches Project Gutenberg through the public [gutendex.com](https://gutendex.com),
which can be slow. To run your own copy of the catalogue, add these lines to `.env`:

```
COMPOSE_PROFILES=store
GUTENDEX_URL=http://gutendex:8000
GUTENDEX_DATABASE_URL=postgres://gutendex:gutendex@gutendex-db:5432/gutendex
```

It needs about 3 GB of disk, twice that during an import, and up to 1.5 GB of memory. The
first import takes over an hour; follow it with `docker compose logs -f gutendex-catalog`.
Until it finishes, searches find little or nothing.

## Behind the app

`GET /api/health` answers 200 when the app and its database are up, for a monitor.
`LOG_LEVEL=debug` says more when something is wrong.
