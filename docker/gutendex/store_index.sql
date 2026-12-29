-- The Store's search index: one row per book the Store can list, with
-- everything it shows already joined, so a search is one indexed table
-- instead of Gutendex's joins over authors, subjects and bookshelves
-- (about a second per search on the VPS, 2026-11-01).
--
-- Only books the Store would offer: a title, a download count, public
-- domain in the US (copyright = false, not null) and an EPUB. The app reads
-- this table and nothing else of Gutendex's schema (lib/gutenberg/store-index.ts).
--
-- Built beside the live table and swapped in by renames inside one
-- transaction, so a reader never sees it half built. Run after every
-- catalogue import (refresh.sh); safe to run again at any time.

SET statement_timeout = 0;
SET work_mem = '32MB';
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Fresh statistics first. Right after a restore there are none, and the
-- planner then picked a plan that ran 15 minutes instead of 45 seconds.
ANALYZE books_book, books_format, books_book_authors, books_person,
  books_book_translators, books_book_languages, books_language,
  books_book_subjects, books_subject, books_book_bookshelves,
  books_bookshelf, books_summary;

DROP TABLE IF EXISTS store_book_next;

CREATE TABLE store_book_next AS
SELECT
  b.gutenberg_id AS id,
  -- Gutendex's own key, which its "newest" and "oldest" sorts use.
  b.id AS pk,
  b.title::text AS title,
  b.download_count AS downloads,
  coalesce(a.people, '[]'::jsonb) AS authors,
  coalesce(t.people, '[]'::jsonb) AS translators,
  coalesce(l.codes, '{}') AS languages,
  coalesce(s.names, '{}') AS subjects,
  coalesce(sh.names, '{}') AS bookshelves,
  coalesce(sm.texts, '{}') AS summaries,
  e.url AS epub_url,
  c.url AS cover_url,
  -- Gutendex matches a search term against the title or any author name,
  -- and a topic against any bookshelf or subject. A newline keeps one
  -- term from matching across two of them: the app never sends one.
  upper(b.title || coalesce(E'\n' || a.names, '')) AS search_text,
  upper(array_to_string(coalesce(sh.names, '{}') || coalesce(s.names, '{}'), E'\n')) AS topic_text,
  -- "An author alive in [from, to]" as Gutendex asks it: some author born
  -- or dead by `to`, and some author born or dead from `from`.
  a.year_min,
  a.year_max
FROM books_book b
JOIN LATERAL (
  SELECT f.url::text AS url FROM books_format f
  WHERE f.book_id = b.id AND f.mime_type = 'application/epub+zip'
  ORDER BY f.id DESC LIMIT 1
) e ON true
LEFT JOIN LATERAL (
  SELECT f.url::text AS url FROM books_format f
  WHERE f.book_id = b.id AND f.mime_type = 'image/jpeg'
  ORDER BY f.id DESC LIMIT 1
) c ON true
LEFT JOIN LATERAL (
  SELECT
    jsonb_agg(jsonb_build_object('name', p.name, 'birth_year', p.birth_year, 'death_year', p.death_year) ORDER BY ba.id) AS people,
    string_agg(p.name::text, E'\n' ORDER BY ba.id) AS names,
    least(min(p.birth_year), min(p.death_year)) AS year_min,
    greatest(max(p.birth_year), max(p.death_year)) AS year_max
  FROM books_book_authors ba JOIN books_person p ON p.id = ba.person_id
  WHERE ba.book_id = b.id
) a ON true
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('name', p.name, 'birth_year', p.birth_year, 'death_year', p.death_year) ORDER BY bt.id) AS people
  FROM books_book_translators bt JOIN books_person p ON p.id = bt.person_id
  WHERE bt.book_id = b.id
) t ON true
LEFT JOIN LATERAL (
  SELECT array_agg(lg.code::text ORDER BY lg.code) AS codes
  FROM books_book_languages bl JOIN books_language lg ON lg.id = bl.language_id
  WHERE bl.book_id = b.id
) l ON true
LEFT JOIN LATERAL (
  SELECT array_agg(su.name::text ORDER BY su.name) AS names
  FROM books_book_subjects bs JOIN books_subject su ON su.id = bs.subject_id
  WHERE bs.book_id = b.id
) s ON true
LEFT JOIN LATERAL (
  SELECT array_agg(bf.name::text ORDER BY bf.name) AS names
  FROM books_book_bookshelves bb JOIN books_bookshelf bf ON bf.id = bb.bookshelf_id
  WHERE bb.book_id = b.id
) sh ON true
LEFT JOIN LATERAL (
  -- Only the first: the Store shows one, and all of them doubled the table.
  SELECT (array_agg(x.text ORDER BY x.text))[1:1] AS texts
  FROM books_summary x
  WHERE x.book_id = b.id
) sm ON true
WHERE b.download_count IS NOT NULL
  AND b.title IS NOT NULL
  AND b.copyright = false;

ALTER TABLE store_book_next ADD CONSTRAINT store_book_next_pkey PRIMARY KEY (id);
CREATE INDEX store_book_next_search ON store_book_next USING gin (search_text gin_trgm_ops);
CREATE INDEX store_book_next_topic ON store_book_next USING gin (topic_text gin_trgm_ops);
CREATE INDEX store_book_next_languages ON store_book_next USING gin (languages);
CREATE INDEX store_book_next_popular ON store_book_next (downloads DESC, id);
CREATE INDEX store_book_next_pk ON store_book_next (pk);
ANALYZE store_book_next;

BEGIN;
DROP TABLE IF EXISTS store_book;
ALTER TABLE store_book_next RENAME TO store_book;
ALTER TABLE store_book RENAME CONSTRAINT store_book_next_pkey TO store_book_pkey;
ALTER INDEX store_book_next_search RENAME TO store_book_search;
ALTER INDEX store_book_next_topic RENAME TO store_book_topic;
ALTER INDEX store_book_next_languages RENAME TO store_book_languages;
ALTER INDEX store_book_next_popular RENAME TO store_book_popular;
ALTER INDEX store_book_next_pk RENAME TO store_book_pk;
COMMIT;
