# Library and Store

Part 3 of three (reader → audio studio → **library and store**). Parts 1
and 2 shipped (Release 2, then PR #219). This part adds a Store for
Project Gutenberg books and turns the Library into a place to organise
the books already there.

The Store layout mockup was agreed in the design session
(`.superpowers/brainstorm/19294-1791925366/content/store-layout.html`,
option B, not committed).

## 1. Why

The owner asked for the Library to be rethought, and for Gutenberg books
to have a home of their own: "a separate page called store where we give
them a lot of functionality for searching books", with "advanced search,
filters, genres and other stuff".

Today, finding a free book means:
- opening the "Find free books" pop-up on the Library (`FindFreeBooks`);
- typing a title or author, choosing one language, and pressing Add.

There is no browsing and no genres, and nothing to say what a book is
before adding it. The Library itself is one grid, with no way to sort,
search or narrow it, and books can only be deleted one at a time.

Success:
- someone with no book in mind can browse by genre and popularity, open
  a book, read what it is, and add it in two taps;
- someone with a book in mind can find it by title or author and narrow
  the results by genre, language and era;
- a reader with thirty books can find the one they want in their Library
  and clear out several at once.

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | The Store browses and searches (owner's choice C): shelves by default, search at the top. | Serves both "nothing in mind" and "something in mind". |
| D2 | Only what the Gutendex API supports (owner: "give them all features the api can give"). No direct reads of Gutendex's database. | Works against the self-hosted Gutendex and public gutendex.com alike; no coupling to its tables. |
| D3 | Filters always visible in a side column; a "Filters" button opens them as a sheet on a phone (owner's choice B). | Every control in view. |
| D4 | A book opens its own page, `/store/book/[id]` (owner's choice A). | Room for the summary and "more like this" shelves; linkable; Back keeps the Store's place. |
| D5 | **Want to read**: a saved list for Store books, kept on the account, shown as a Library tab (owner's choice A). Not favourites. | Saves a book without downloading it. |
| D6 | The Library becomes your books, organised: tabs, sort, search, and **Select** for deleting several at once (owner's choice A, plus the select request). | The Store takes over finding books; the Library is for what is already there. |
| D7 | Two PRs: Store + book page + Want to read, then the Library. | Each is reviewable and shippable alone. |
| D8 | Additive schema only: `books.gutenberg_id` and a `want_to_read` table. | Release switching must stay safe (RELEASES.md). |

## 3. What Gutendex offers, and so what the Store offers

From `garethbjohnson/gutendex` (`books/views.py`), the `/books` endpoint:

| Parameter | Behaviour | Store control |
|---|---|---|
| `search` | Case-insensitive substring, title **or** author name; the first 4 words, ANDed | Search box ("Search titles and authors") |
| `topic` | One case-insensitive phrase, matched in bookshelves or subjects | Genre (a list) and subject links on book pages |
| `languages` | Comma-separated codes; a book matches any | Language checkboxes |
| `author_year_start` / `author_year_end` | An author alive in the range; negative years are BCE | Author's era: from and to years, plus quick picks |
| `sort` | `popular` (downloads, the default), `descending` / `ascending` (by Gutenberg id: newest or oldest added) | Sort: Most read, Newest added, Oldest added |
| `copyright` | `false` = public domain in the US | Always `false`, not shown |
| `mime_type` | Prefix match on a format | Always `application/epub`, not shown |
| `ids` | Comma-separated ids | Want to read's lookups |

Page size is fixed at 32. Each book carries `title`, `authors` (name,
birth and death year), `translators`, `summaries`, `subjects`,
`bookshelves`, `languages`, `download_count` and `formats`.

What the Store will **not** offer, because the API cannot:
- title-only or author-only search;
- more than one genre at once, or excluding one;
- counts next to filters;
- A–Z sorting;
- full-text search, length, or publication date.

## 4. The Store

### 4.1 Pages and navigation

- `/store`: browsing and results. Signed-in only, like today's search.
- `/store/book/[id]`: one book.
- The top band gains **Library | Store** tabs on both pages and the
  Library.

### 4.2 `/store`

**Layout.**
- **Wide screens:** search across the top, the filter column on the left
  (about 14rem), content on the right.
- **Phones:** search, then a "Filters" button showing how many are on,
  which opens the column as a sheet.

**The filter column.**
- **Genre**: a single choice from a fixed list of the catalogue's
  categories. The bookshelf names are `Category: …` (for example
  `Category: Crime, Thrillers and Mystery`) and are sent as `topic`.
  - The list is ordered by size and shows short labels ("Crime &
    mystery").
  - The first eight are always visible; "More genres" shows the rest.
  - A subject reached from a book page shows as the active genre with its
    own label ("Subject: Detective and mystery stories") and can be
    cleared.
  - Genre and subject are one choice between them, because Gutendex takes
    one `topic`: picking either replaces the other.
- **Language**: checkboxes from `lib/gutenberg/languages.ts`. English is
  on by default; "Any language" clears them.
- **Author's era**: from and to years, each optional, with "BC" choices.
  Quick picks: Ancient (to 500), Medieval (500–1500), 1500–1800, 1800s,
  1900s.
- **Sort**: Most read (default), Newest added, Oldest added.
- **Clear all**, shown when anything differs from the default.

**Default content.** With no query and default filters, the Store shows
shelves, each a horizontal row of covers with "See all":
1. Most read (`sort=popular`)
2. Newly added to Project Gutenberg (`sort=descending`)
3. Crime & mystery
4. Science fiction & fantasy
5. Adventure
6. Romance
7. Philosophy & ethics
8. Poetry

Shelves 3–8 use the genre's `topic`. "See all" selects that genre or sort.
Every shelf respects the selected languages.

**Results.** Any query or non-default filter replaces the shelves with:
- a grid of covers;
- a line with the count, in words ("1,578 books");
- the active filters as removable chips;
- **Load more** (the next 32).

A search with no results says so, names what was searched for, and offers
Clear all.

**URL state.** Everything above lives in the query string, for example
`/store?q=holmes&genre=crime-mystery&lang=en,fr&from=1800&to=1900&sort=popular`.
Back, reload and shared links restore it. "Load more" pages are client
state and are not in the URL.

**Each cover:**
- cover image, title, author;
- a ✓ "In your Library" badge when an existing book has this Gutenberg id;
- a bookmark toggle for Want to read;
- a tap opens the book page.

### 4.3 `/store/book/[id]`

**Top.** The cover (large), title, author with dates ("Arthur Conan Doyle,
1859–1930"), translators if any, languages, and the download count in
words ("96,353 downloads").

**Actions.**
- **Add to Library**: uses the existing download manager. It shows
  progress, then **In your Library · Open**, which links to `/books/[id]`.
  For a book already added it shows that state on arrival.
- **Want to read**: a toggle beside it, hidden once the book is in the
  Library.

**About.**
- The first summary, as Gutendex gives it. Gutenberg's summaries are
  machine-written; this is shown as-is under "About this book".
- Genres: the `Category:` bookshelves as links to `/store?genre=…`.
- Subjects as links to `/store?subject=…`.

**Shelves.**
- "More by {author}": `search` = the author's surname and forename,
  excluding this book.
- "More in {first genre}".

**Back** returns to the Store with its filters and scroll position, through
browser history.

A book that does not exist, has no EPUB or is not public domain in the US
answers the app's not-found page.

### 4.4 Data and errors

- The Store and book pages are server components. They call Gutendex
  through `lib/gutenberg/gutendex.ts`, which is extended to take every
  parameter in §3 and to return summaries, subjects, bookshelves and
  translators.
- Answers are cached in memory for 5 minutes per distinct query, as
  `cachedSearch` does today.
- Each shelf is its own Suspense boundary: a slow shelf shows its
  skeleton, and the page around it renders.
- "Load more" and filter changes on the client go through
  `GET /api/store/search`:
  - signed-in only and rate-limited, like today's search;
  - parses and caps every parameter (query up to 100 characters, page up
    to 500, years -3000 to 2100, language codes from the known list);
  - answers 400 for anything else.
- If Gutendex is down or still importing:
  - the Store shows "The Store is unavailable right now. Your Library is
    unaffected." with Try again;
  - a book page shows the same.
  - Nothing else in the app depends on it.
- Book bytes keep coming only from gutenberg.org, through the existing
  checked proxy (`lib/gutenberg/proxy.ts`). Downloading does not change.

## 5. Want to read

- **Table `want_to_read`:**
  - `user_id`;
  - `gutenberg_id`;
  - `title`, `author` (copied when saved, so the list renders without
    Gutendex; the cover comes from the existing
    `/api/gutenberg/[id]/cover` proxy);
  - `created_at`.
  - Primary key `(user_id, gutenberg_id)`.
- **`PUT /api/want-to-read/[gutenbergId]`** saves a book. The server looks
  the book up in Gutendex itself and never trusts a title sent by the
  client. Saving twice is a no-op.
- **`DELETE /api/want-to-read/[gutenbergId]`** removes it. A row that is
  not this account's answers 404.
- When a book is added to the Library with a Gutenberg id, any
  Want-to-read row for it is deleted in the same request.
- The toggle is optimistic, and puts itself back with a short message if
  the request fails.

## 6. The Library

### 6.1 Tabs

Each tab shows its count. The tabs are:
- **Reading**: started and not finished. Started means a saved reading
  position past the first passage.
- **Not started**
- **Finished**: `finishedAt` set.
- **All**
- **Want to read**

The page opens on Reading when it has anything, otherwise All. The tab is
in the URL (`/library?tab=finished`).

### 6.2 Above the shelf

- "Continue where you left off" stays as it is.
- **Search** filters the current tab by title or author as you type,
  client-side; the list is already on the page.
- **Sort**: Recently read (default), Recently added, Title, Author. It is
  in the URL.
- **Add EPUB**: a button that opens the file picker. Dropping a file
  anywhere on the page still uploads it.
- **Browse the Store**: a link to `/store`.
- **Select**: see §6.4.

The old upload strip and "Find free books" pop-up are removed. The
download manager stays, because the Store uses it.

### 6.3 Want to read tab

A grid of the saved books:
- cover, title, author;
- **Add to Library**, through the download manager, after which the book
  leaves this tab;
- a remove control;
- a tap opens the book's Store page.

Empty, it says "Books you save in the Store appear here", with a link to
the Store.

### 6.4 Select

- **Select** puts the shelf in selection mode:
  - each cover shows a check;
  - a tap toggles it rather than opening the book;
  - Space toggles the focused card;
  - per-card delete controls are hidden.
- A bar fixed at the bottom shows "N selected", **Select all** (in the
  current tab and search), **Delete**, and **Cancel**. Esc cancels.
- Delete confirms once, inline in the bar: "Delete 3 books? Their text,
  notes and all of their audio go too. This cannot be undone." with Delete
  permanently / Keep them.
- Books are deleted one after another through the same path as a single
  delete (`useDeleteBook`'s steps), which also removes this browser's
  copies of their audio. Progress reads "Deleting 2 of 3…".
- If one fails, the rest continue. The bar then names the books that were
  not deleted and why, and the shelf refreshes.
- Select is not offered on the Want to read tab.

## 7. Schema and releases

**Migration 1:** `books.gutenberg_id integer null`, indexed with `user_id`.
- Set only by a Store add.
- The add request carries the id. The server checks only that it is a
  positive integer: it labels the reader's own book, so the Store can show
  "In your Library", and grants nothing.
- Books added before this keep null and simply show no ✓ in the Store.

**Migration 2:** the `want_to_read` table.

Both migrations are additive and are applied to `DATABASE_URL` and
`DATABASE_URL_TEST`. RELEASES.md gets an entry for the next release
saying so. Rendition and storage keys are untouched.

## 8. Testing

A few tests, each tied to one decision:
1. **Store URL → Gutendex parameters.**
   - Genre, subject, several languages, BCE years, sort.
   - Bad input: an unknown language, `from` after `to`, a page past 500.
2. **Want to read is per-account.**
   - Another account's delete answers 404.
   - Adding the book to the Library removes it from the list.
3. **A Store add records `gutenberg_id`,** and the Store marks that book
   ✓.
4. **Multi-delete continues past a failure** and reports the book that
   failed.
5. **Library tab and sort.**
   - Which tab a book falls in (reading, not started, finished).
   - The default tab when nothing is in progress.

Then Chrome on localhost, desktop and phone width:
- browse, filter, open a book, add it, save one for later;
- the Library tabs, search and sort;
- Select-delete two books.

## 9. Out of scope

- Favourites.
- Recommendations from what you have read.
- Direct reads of Gutendex's database.
- A–Z sort, counts next to filters, and several genres at once.
- Matching books added before this change to their Gutenberg ids.
