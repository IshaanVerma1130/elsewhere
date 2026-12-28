# Chunking

A book is cut into **passages** (called chunks in the code), usually 150 to
250 words each. A passage is the unit of everything: it is synthesised, stored,
retried, cached and played on its own.

The size is a trade. Smaller passages start playing sooner and lose less when
one fails, but each boundary is another file and another seam. Larger ones
sound smoother but keep the listener waiting.

```mermaid
flowchart LR
  A["Book file"] --> B["Extract<br/>text and blocks"]
  B --> C["Clean<br/>cleanupText"]
  C --> D["Prepare<br/>prepareChapter"]
  D --> E["Split sentences<br/>segmentSentences"]
  E --> F["Pack passages<br/>chunkText"]
  F --> G[("chunks")]
```

## 1. Extract: text and blocks

The browser turns each chapter into two things (`lib/book`, `lib/epub`,
`lib/pdf`):

- **The text**: one plain string. This is the spine.
- **Blocks**: ranges over that string saying "this stretch is a heading", "a
  quote", "a table", with bold, links and so on as ranges inside them.

Because structure is only ranges, formatting can be drawn without moving a
single offset. A note marker or a page number is attached at a point and never
put in the text, so it is never read aloud.

PDFs have no structure to extract, so it is rebuilt: running heads are removed,
columns are put in order, paragraphs are joined across pages, and headings,
lists, tables and equations are recognised from the layout.

## 2. Clean

`cleanupText` (`lib/text/cleanup.ts`) removes citation markers such as `[12]`
and normalises whitespace: two or more newlines become a paragraph break, a
single one becomes a space.

Cleaning changes lengths, which would shift every block after the first edit.
So `cleanupTextWithMap` also returns where each original character ended up,
and the blocks are moved with it. Cleaning twice gives the same result, which
lets both the browser and the server do it.

## 3. Prepare: where a passage must end

`prepareChapter` (`lib/text/prepare.ts`) finds the **hard breaks**: places where
the book changes what kind of thing it is saying.

| Breaks a passage | Does not |
|---|---|
| Before and after a heading (h1 to h3) | Between list items |
| Before and after a block quote | Between ordinary paragraphs |
| Before and after a table, code listing or figure caption | |

Without them, a heading runs into the first sentence after it: "4. Why Trade?
Trading appears deceptively easy", in one breath. List items are left alone
because a twenty-item list would become twenty two-word files.

Tables, code listings and figure captions become passages of their own, marked
`narrated: false`. They are shown and never spoken.

## 4. Split into sentences

`segmentSentences` (`lib/text/sentences.ts`) uses the platform's
`Intl.Segmenter`, one paragraph at a time, then repairs what it gets wrong:

- a title never ends a sentence: "Dr. Watson";
- a capital initial joins the capitalised word after it: "J. M. Barrie";
- "etc.", "St." and "No." join only when the next word is lowercase.

## 5. Pack into passages

`chunkText` (`lib/text/chunk.ts`) adds whole sentences to a passage until one of
these is true:

1. The next sentence would cross a **hard break**. End here.
2. The next sentence would take it **over 250 words**. End here.
3. It has reached **250 words**. End here.
4. It has **150 words or more and a paragraph just ended**. End here.

So passages prefer to end where a paragraph does. A sentence is never cut: one
longer than 250 words becomes a passage by itself, and the voice engine splits
it later.

Each passage is stored with its exact range in the chapter (`charStart`,
`charEnd`), its word count, and the offsets of its sentences relative to its own
start.

## Why offsets belong to the passage

Highlights, bookmarks, word timings and the reading position are all "passage,
plus a character offset". That survives a change of type size, theme, view,
voice or device, because none of those touch the text.

It also means **changing the chunker is a breaking change**. A boundary moved
by one word would detach marks and make existing audio wrong. Books keep the
passages they were uploaded with. *Upgrade formatting* re-reads a file but only
attaches the new formatting if the text gives exactly the same passages.

Open an issue before touching `chunk.ts`, `sentences.ts`, `cleanup.ts` or
`prepare.ts`.

## What gets narrated

Each chapter is tagged `front`, `body` or `back`. Contents pages, copyright
notices and indexes are detected and left out of the narration, but stay
readable. Readers can move the start and end themselves
(`lib/book/narration-range.ts`). That changes only the tags, so audio already
made for a chapter comes back if the range takes it in again.
