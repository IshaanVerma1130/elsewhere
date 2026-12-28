# Project Gutenberg search and add — Plan

Status: built on `feat/gutenberg-search`. See **What reality changed** at the end: several assumptions below were wrong, and the text above is left as it was planned.

**Goal:** In the Library, search Project Gutenberg and add a book in one click, with stable, resumable downloads. Branch `feat/gutenberg-search`.

## Facts

- Gutendex (`github.com/garethbjohnson/gutendex`): `GET {base}/books?search=…&languages=en&page=N` → `{ count, next, previous, results: [{ id, title, authors, languages, download_count, copyright, formats: { mime: url } }] }`; `GET {base}/books/{id}`. The EPUB is `formats['application/epub+zip']`; the cover is `formats['image/jpeg']`. (**Verify** against the running instance.)
- Upload is **client-side**: `lib/upload/client.ts` parses the EPUB in the browser, hashes it, and posts text and images in batches to `app/api/books/route.ts`. Duplicate uploads are already blocked.
- gutenberg.org sends no CORS headers, so the browser cannot fetch the EPUB directly.
- Typical EPUBs are 0.1–5 MB. Gutenberg supports HTTP `Range` requests (**verify**).

## Decisions (confirmed)

- **Self-host Gutendex on the VPS** as a service in `docker-compose.yml`, with its own database in the existing Postgres, the catalog imported on first run and refreshed weekly. Reachable only inside the compose network. App env `GUTENDEX_URL` (default `https://gutendex.com` for local dev). Remember: `.env` is never printed or staged.
- **No stored book files.** Nothing is cached on the server's disk; Gutendex holds only its catalog index.
- **Stream-through proxy, no temp directory:** `GET /api/gutenberg/[id]/epub` looks the id up on Gutendex, takes the EPUB URL **from that response**, requires the host to be `gutenberg.org` or a subdomain (after redirects too), enforces a size cap, and streams the bytes to the browser, passing `Range` through. Fallback only if the pass-through proves flaky: a temp file with a short expiry plus a sweeper.
- **Client download manager** (`components/library/DownloadManagerHost.tsx` in the root layout, like `UploadQueueHost`, so downloads survive navigation): one download at a time, retry with backoff, resume by byte range, pause and cancel, progress on the Add button and in a small tray. On completion it hands the `File` straight to the existing upload path, so there is no extra click, and progress/hashing/duplicate-blocking are reused.
- Search route: `GET /api/gutenberg/search?q=&page=&lang=` returns a trimmed `{ id, title, authors, language, downloads, coverUrl, copyrighted }`; small in-memory cache for a few minutes.
- Both routes use `withRoute`, are scoped per user, and use any per-user rate limiting it offers (**verify**).
- UI: "Find free books" button beside `UploadDropzone` opens a dialog: debounced search, English by default with a language filter, cover/title/author/downloads, Add, Load more. Results labelled "Public domain in the US".
- Duplicates: rely on the existing duplicate block's message.

## Tasks

1. Compose service for Gutendex (own DB, catalog import, weekly refresh); app env.
2. `lib/gutenberg/gutendex.ts`: fetch, trim, host allowlist (pure, testable).
3. The two routes (a `route.ts` exports only handlers), with Range passthrough.
4. Download manager (queue, retry/backoff, resume, pause/cancel) and its tray.
5. Search dialog and wiring into the upload path.
6. Error and empty states (search unavailable, download failed after retries).

## Tests (few)

- Allowlist: a URL on another host, including via redirect, is refused (the security decision).
- Download manager: a dropped connection resumes from the last byte, not from zero (the bug this exists to prevent).
- Search route trims the Gutendex shape (one mocked-fetch test).
- auth-coverage covers the route guard automatically.

`build:verify` required. Verify a real download, with the connection interrupted, in system Chrome.

## What reality changed (found while building, 7 Oct 2026)

Each **verify** item, checked against a running Gutendex and gutenberg.org:

- **Gutendex path.** `/books?...` answers a 301 to `/books/?...`. The code calls `/books/` and `/books/{id}/` directly. Fields confirmed: `formats['application/epub+zip']` and `formats['image/jpeg']` exist, `languages` is an array, `download_count` and `copyright` are as planned. **`copyright` can be `null`** (catalogue does not say), so "Public domain in the US" is only claimed for `copyright === false`; the search asks Gutendex for `copyright=false` and `mime_type=application/epub+zip`, and the trim drops anything else. The planned `copyrighted` field was dropped from the trimmed shape: every result is `false` by construction.
- **The EPUB URL is a redirect, not a file.** `formats['application/epub+zip']` is `https://www.gutenberg.org/ebooks/1342.epub3.images`, which answers 302 to `/cache/epub/1342/pg1342-images-3.epub`. The host allowlist is therefore applied on every hop (`redirect: 'manual'`, followed by hand), not only on the first URL.
- **Range works** on the final file (200 with `accept-ranges: bytes`; `bytes=0-999` answers 206). The proxy forwards `Range` and `If-Range` and passes `Content-Range`/`ETag` back; the client sends `If-Range` with the ETag so a changed file is never spliced.
- **Covers cannot be loaded straight from gutenberg.org.** `next.config.ts` makes every page cross-origin isolated (`Cross-Origin-Embedder-Policy: require-corp`), which blocks a cross-origin `<img>` unless it sends CORP/CORS, and gutenberg.org sends neither. A third route, `GET /api/gutenberg/[id]/cover`, proxies the cover with the same URL-from-Gutendex and host rules. Not in the plan.
- **Sizes.** The 0.1-5 MB guess was low for illustrated books: Pride and Prejudice with images is 24.8 MB. The cap is 64 MB, and it is enforced on the byte count as well as on Content-Length.
- **Rate limiting.** `withRoute` offers per-IP limit classes (not per-user). A `gutenberg` class (120/min) covers all three routes; it is sized for a dialog's 32 cover requests plus resumed downloads.
- **Compose.** The postgres init script runs only on an empty volume, so it cannot create Gutendex's database on an existing deployment: `docker/gutendex/bootstrap_db.py` creates the role and database on every start instead, and Gutendex runs as its own role. `manage.py updatecatalog` swallows its own exceptions and exits 0, so the refresh loop judges a run by the book count afterwards. The first import took 5155 s (86 minutes) for 79,557 books, on this container, and the volume is about 2.5 GB (5 GB while importing). `app` depends on the catalogue stack with `service_started`, not healthy, so an unhealthy catalogue cannot keep the app down.
- **Public gutendex.com is not usable for the default**: in testing one request timed out at 60 s and another took 16 s. The app's default `https://gutendex.com` is kept for `npm run dev`; searches time out after 20 s and show "Search is unavailable right now".
- **A second copy of a title is not a duplicate.** The duplicate block is by content hash; Gutenberg's file for a book already on the shelf from another source is added, and the upload path reports `similar`. The tray says "Added. You already had X."

Not done: a language filter beyond ten fixed languages; pausing during the add step (the upload path has no abort); chunked multi-connection downloads.
