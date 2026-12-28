import { sql } from 'drizzle-orm'
import {
  pgTable,
  text,
  timestamp,
  integer,
  bigint,
  jsonb,
  primaryKey,
  unique,
  uniqueIndex,
  index,
  boolean,
  uuid,
} from 'drizzle-orm/pg-core'
import type { AdapterAccountType } from 'next-auth/adapters'
import type { WordTiming } from '@/lib/read-along/word-timing'

export type SentenceOffset = { start: number; end: number }

/** A formula: the range of its words in the block's text, and the MathML to draw there instead. */
export type MathRange = { start: number; end: number; mathml: string }
/**
 * A note reference: the point in the block's text it follows, the marker
 * the book printed there, and the note's words. A point, not a range: the
 * marker is never in the text, so it is never narrated.
 */
export type NoteRange = { at: number; label: string; text: string }
/**
 * A link's words, by their range in the block, and where it leads: a web
 * address, or a place in this book as a chapter index and an offset into
 * that chapter's text.
 */
export type LinkRange = { start: number; end: number; href?: string; chapter?: number; at?: number }
/** One cell of a table, as plain text. */
export type TableCell = { text: string; header?: boolean; colspan?: number }
/** A table as the book laid it out: its rows, and the caption above it. */
export type TableData = { rows: { cells: TableCell[] }[]; caption?: string }
export type BlockKind = 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'blockquote' | 'hr' | 'figure' | 'code' | 'table'
export type MarkKind = 'em' | 'strong' | 'code' | 'sup' | 'sub' | 'smallcaps' | 'underline' | 'strike' | 'small' | 'br'

/** Inline emphasis, as offsets into its own block's text. */
export type Mark = { start: number; end: number; kind: MarkKind }

/**
 * A run of a chapter, as a range over that chapter's text.
 *
 * Ranges rather than nested nodes, because the text stays the single spine
 * that chunks, sentence offsets and the narration highlight all index into.
 * A block only says "this stretch is a heading", which is additive - nothing
 * downstream has to learn a new shape.
 *
 * This replaces the earlier imageRefs column: a picture is now simply a
 * zero-width block, rather than a second parallel system for positioning
 * things in chapter text.
 */
export type ChapterBlock = {
  kind: BlockKind
  start: number
  end: number
  marks: Mark[]
  ordered?: boolean
  href?: string
  /** For `code`: the program exactly as printed, line breaks and indentation kept. */
  code?: string
  /** For `code`: the language the book named, when it named one. */
  lang?: string
  /** Set centred or to the right, as the book did (an epigraph's source, a centred line). */
  align?: 'center' | 'right'
  /** For `table`: the rows as the book laid them out. */
  table?: TableData
  /** Inside a sidebar, note or tip. */
  boxed?: boolean
  /** A definition, set in from its term. */
  indent?: boolean
  /** A defined term, set bold. */
  term?: boolean
  /** Formulas in this block. */
  maths?: MathRange[]
  /** Note references in this block. */
  notes?: NoteRange[]
  /** Links in this block. */
  links?: LinkRange[]
  /** An end-of-proof or end-of-example mark, drawn at the margin. */
  endMark?: string
  /** A PDF's printed pages that begin in this block, by label. Absent from every other book. */
  pages?: string[]
}

export type BookStatus =
  | 'uploaded'
  | 'parsing'
  | 'ready'
  | 'failed'
  | 'quota_exhausted'

export type ChunkStatus =
  | 'pending'
  | 'normalizing'
  | 'normalized'
  | 'synthesizing'
  | 'ready'
  | 'failed'

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID())

// --- Auth.js tables -------------------------------------------------------

export const users = pgTable('user', {
  id: id(),
  name: text('name'),
  email: text('email').notNull(),
  emailVerified: timestamp('email_verified', { mode: 'date' }),
  image: text('image'),
})

export const accounts = pgTable(
  'account',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').$type<AdapterAccountType>().notNull(),
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    refresh_token: text('refresh_token'),
    access_token: text('access_token'),
    expires_at: integer('expires_at'),
    token_type: text('token_type'),
    scope: text('scope'),
    id_token: text('id_token'),
    session_state: text('session_state'),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })],
)

export const sessions = pgTable('session', {
  sessionToken: text('session_token').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expires: timestamp('expires', { mode: 'date' }).notNull(),
})

export const verificationTokens = pgTable(
  'verification_token',
  {
    identifier: text('identifier').notNull(),
    token: text('token').notNull(),
    expires: timestamp('expires', { mode: 'date' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
)

// --- Application tables ---------------------------------------------------

export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  geminiApiKeyEncrypted: text('gemini_api_key_encrypted'),
  openrouterApiKeyEncrypted: text('openrouter_api_key_encrypted'),
  defaultVoice: text('default_voice'),
  defaultSpeed: text('default_speed').default('1.0'),
  defaultProvider: text('default_provider'),
  /** 'small' | 'standard' | 'large'. */
  readingSize: text('reading_size').notNull().default('standard'),
  /** 'literata' | 'hyperlegible' | 'source-serif' | 'archivo'. */
  readingFace: text('reading_face').notNull().default('literata'),
  /** 'tight' | 'standard' | 'loose'. */
  readingLeading: text('reading_leading').notNull().default('standard'),
  /** Whether the word being spoken is underlined as it is read. */
  readingWordHighlight: boolean('reading_word_highlight').notNull().default(true),
  /** 'narrow' | 'standard' | 'wide' - the text column's width. */
  readingMargins: text('reading_margins').notNull().default('standard'),
  readingJustify: boolean('reading_justify').notNull().default(false),
  /** Body text at weight 500. */
  readingBold: boolean('reading_bold').notNull().default(false),
  /**
   * 'scroll' | 'pages': how every book opens unless the reader switched
   * that book. Null until chosen at first sign-in, which is what asks.
   */
  readerDefaultView: text('reader_default_view'),
  /**
   * When the first-run tours were finished or skipped (components/tour).
   * Per account, not per browser, so a second device does not tour again.
   * Null means not yet seen; "Replay tour" in Settings clears them all.
   * Themes and Studio are toured the first time their sheet opens.
   */
  tourLibrarySeenAt: timestamp('tour_library_seen_at'),
  tourReaderSeenAt: timestamp('tour_reader_seen_at'),
  tourThemesSeenAt: timestamp('tour_themes_seen_at'),
  tourStudioSeenAt: timestamp('tour_studio_seen_at'),
})

export const books = pgTable(
  'books',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    author: text('author'),
    sourceFilename: text('source_filename').notNull(),
    status: text('status').$type<BookStatus>().notNull().default('uploaded'),
    ttsProviderId: text('tts_provider_id'),
    voiceId: text('voice_id'),
    jobId: text('job_id'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
    /** When the reader reached the end. Null until then; never moved after. */
    finishedAt: timestamp('finished_at'),
    /**
     * Where this book's audio lives: one place, never two. Null until the
     * first run chooses. Changes only as a whole book - see
     * lib/storage/quota.ts settleReservation and lib/storage/home.ts.
     */
    audioHome: text('audio_home').$type<'cloud' | 'device'>(),
    audioDeviceId: text('audio_device_id'),
    audioDeviceLabel: text('audio_device_label'),
    /** Project Gutenberg's book number, when the book was added from the Store; null for uploads. */
    gutenbergId: integer('gutenberg_id'),
    /**
     * SHA-256 of the EPUB file the browser read, lowercase hex. Null for a
     * book uploaded before this existed, or from a browser with no
     * crypto.subtle; nulls never collide in the index below.
     */
    contentHash: text('content_hash'),
    /**
     * The cloth the book is bound in, as an id from lib/cloth/swatches.ts -
     * never a colour, so the tones can be re-tuned without touching rows.
     * Set from the cover when it is stored; null means "no cover read yet",
     * and the book takes its title's cloth until one is.
     */
    cloth: text('cloth'),
    /**
     * The book's own stylesheet, cleaned and scoped to the reading column
     * (lib/book/css-clean.ts). Null for a book read without its markup:
     * every book from before foliate, and every PDF.
     */
    css: text('css'),
    /**
     * A book that is not an ebook proper: 'pdf' (read from its page layout)
     * or 'cbz' (pictures: read, never narrated). Null for EPUB, MOBI,
     * FB2 and every book from before this.
     */
    format: text('format').$type<'pdf' | 'cbz'>(),
    /** Said once at the top of the book: a PDF's scanned pages that were left out. */
    notice: text('notice'),
  },
  (t) => [
    index('books_user_idx').on(t.userId),
    /*
     * One copy of a file per reader. Scoped by user: another reader's
     * identical file is not a duplicate and must not be visible as one.
     * This is the guarantee; createBook's lookup is only the fast path.
     */
    uniqueIndex('books_user_content_hash_uq').on(t.userId, t.contentHash),
    index('books_user_gutenberg_idx').on(t.userId, t.gutenbergId),
  ],
)

/** Store books a reader saved to read later. Not downloaded; one row per account per book. */
export const wantToRead = pgTable(
  'want_to_read',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    gutenbergId: integer('gutenberg_id').notNull(),
    /** Copied from Gutendex when saved, so the list renders without it. */
    title: text('title').notNull(),
    author: text('author'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.gutenbergId] })],
)

/** A chapter's place in the book: its text, or the apparatus around it. */
export type ChapterMatter = 'body' | 'front' | 'back'

export const chapters = pgTable(
  'chapters',
  {
    id: id(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    title: text('title').notNull(),
    charStart: integer('char_start').notNull(),
    charEnd: integer('char_end').notNull(),
    // Nesting level from the book's own contents list, 0 for top level. A
    // contents list is a tree, and reading it flat made "PART 1" and the
    // chapters under it arrive indistinguishable. Defaulted rather than
    // required: rows written before this existed genuinely do not know.
    depth: integer('depth').notNull().default(0),
    // The chapter's structure, as ranges over its text: headings, lists,
    // rules, pictures and inline emphasis. Kept on the chapter rather than
    // the chunk because chunking happens on the server, after upload, and an
    // offset into the chapter's text survives a re-chunk where a chunk id
    // would not.
    blocks: jsonb('blocks').$type<ChapterBlock[]>().notNull().default([]),
    /**
     * Where this chapter sits relative to the book itself.
     *
     * Three states rather than a flag, because the two kinds of apparatus
     * want different things. `front` is the cover, title page, copyright
     * and contents - nobody opens a book there, so it is collapsed out of
     * the way and kept out of the sidebar. `back` is the index, the
     * sources, the acknowledgments - real pages a reader may well want to
     * read, so they stay in the sidebar and in the running text. Neither is
     * ever narrated.
     *
     * Stored rather than derived, and never dropped at ingest: if the
     * detection is wrong the text is still here, and can be reclassified
     * without the reader re-uploading anything.
     */
    matter: text('matter').$type<ChapterMatter>().notNull().default('body'),
    /**
     * The chapter's own markup, cleaned (lib/book/clean.ts), for the reader
     * to show as the book set it. Its walk (lib/book/text-walk.ts) is the
     * chapter's text. Null means "read from blocks": every book from before
     * this, every PDF, and a chapter too large to send with its markup.
     */
    html: text('html'),
  },
  (t) => [
    index('chapters_book_idx').on(t.bookId),
    unique('chapters_book_index_uq').on(t.bookId, t.index),
  ],
)

export const chunks = pgTable(
  'chunks',
  {
    id: id(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    rawText: text('raw_text').notNull(),
    normalizedText: text('normalized_text'),
    // Which normalizer produced normalized_text. Normalization is a
    // "run once and persist" step, and both degradations are silent — the
    // Gemini normalizer swallows errors and returns raw text, and
    // createNormalizer falls back to RulesNormalizer when no key is
    // available — so without this stamp a stretch of rules-normalized
    // chunks is indistinguishable from LLM-normalized ones and impossible
    // to target for a re-run. Nullable: rows written before this column
    // existed genuinely do not know.
    normalizerId: text('normalizer_id'),
    wordCount: integer('word_count').notNull(),
    charStart: integer('char_start').notNull(),
    charEnd: integer('char_end').notNull(),
    sentenceOffsets: jsonb('sentence_offsets')
      .$type<SentenceOffset[]>()
      .notNull(),
    status: text('status').$type<ChunkStatus>().notNull().default('pending'),
    /**
     * Whether this passage is spoken. False for a figure caption, which
     * ingest cuts into a chunk of its own: read under its picture, never
     * read aloud mid-paragraph. Defaulted true so every chunk written before
     * this existed keeps the audio already made for it.
     */
    narrated: boolean('narrated').notNull().default(true),
    attempts: integer('attempts').notNull().default(0),
    errorMessage: text('error_message'),
  },
  (t) => [
    index('chunks_book_idx').on(t.bookId),
    unique('chunks_book_index_uq').on(t.bookId, t.index),
  ],
)

/**
 * Cloud space promised to one book before its bytes arrive, so a move or a
 * run is admitted whole or not at all, and two can never both claim the
 * same free space. One per book.
 */
export const storageReservations = pgTable('storage_reservations', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  bookId: text('book_id').notNull().references(() => books.id, { onDelete: 'cascade' }).unique(),
  kind: text('kind').$type<'move-to-cloud' | 'generate-to-cloud'>().notNull(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  deviceId: text('device_id').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const audioRenditions = pgTable(
  'audio_renditions',
  {
    id: id(),
    chunkId: text('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    providerId: text('provider_id').notNull(),
    voiceId: text('voice_id').notNull(),
    // NULL means the bytes are not on the server: in browser-storage mode the
    // listener's own IndexedDB holds them, and the server never sees a byte of
    // audio. The row still exists for durationMs, which buildTimeline needs to
    // size the slot - so even a device holding none of the audio renders a
    // correctly proportioned scrubber rather than an estimate.
    //
    // This is also why hit() must not treat a row as a cache hit on its own:
    // "a rendition exists" and "THIS device can play it" stopped being the
    // same statement when this column became nullable.
    storageKey: text('storage_key'),
    /** Bytes on the server; null whenever storageKey is null. */
    sizeBytes: integer('size_bytes'),
    /**
     * Set while the file counts against a reservation that has not settled,
     * so quota counts it once - as reserved, not also as stored.
     */
    reservationId: text('reservation_id').references(() => storageReservations.id, { onDelete: 'set null' }),
    durationMs: integer('duration_ms').notNull(),
    /**
     * When each word starts, for the read-along: [charStart, charEnd,
     * startMs] on the chunk's raw text. Null when there are none (a
     * provider that reports no word times, or text with no exact map).
     */
    wordTimings: jsonb('word_timings').$type<WordTiming[]>(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('renditions_chunk_provider_voice_uq').on(
      t.chunkId,
      t.providerId,
      t.voiceId,
    ),
    /*
     * The lookup /api/audio/[key] authorises with, and the invariant it
     * relies on.
     *
     * `canUserAccessKey` finds the rendition by storage_key and then
     * checks the owning book. Without this index that is a sequential
     * scan of every rendition on the service - not the caller's, all of
     * them - on every audio request. Measured on this database at 65,000
     * rows (about ten users with five books each): 2.63ms scanning
     * against 0.027ms indexed, and the gap grows linearly.
     *
     * PARTIAL for size, not for correctness: Postgres already treats
     * NULLs as distinct, so a plain unique index would also accept the
     * all-NULL rows browser-storage mode produces (verified). What the
     * predicate buys is an index that stays EMPTY while this deployment
     * stores nothing server-side, rather than one carrying an entry per
     * rendition that can never be matched. It starts doing real work the
     * moment anyone sets LOCAL_STORAGE_DIR or the R2_* variables.
     *
     * UNIQUE, because canUserAccessKey trusts a key to identify exactly
     * one rendition: two rows sharing a key would let one reader's
     * authorisation match another reader's audio. Keys already are
     * unique - renditionKey() is derived from (chunk, provider, voice),
     * which the constraint above already makes unique - so this enforces
     * what is true rather than imposing something new.
     */
    uniqueIndex('renditions_storage_key_uq')
      .on(t.storageKey)
      .where(sql`${t.storageKey} is not null`),
    /*
     * Settle, cancel, and Part 3's per-upload staged-bytes sum all filter
     * renditions by reservation_id, and the ON DELETE SET NULL above fires
     * for every rendition under a reservation whenever one is deleted.
     * PARTIAL, same reasoning as the index above: almost every rendition's
     * reservation_id is NULL once its upload has settled, so a plain index
     * would carry an entry for nearly every row in the table to serve
     * lookups that only ever ask about the small in-flight minority.
     */
    index('renditions_reservation_idx')
      .on(t.reservationId)
      .where(sql`${t.reservationId} is not null`),
  ],
)

/**
 * Narration done, one row per (chunk, provider, voice), kept after the
 * book is gone.
 *
 * `chunkId` is deliberately NOT a foreign key. The free tier caps hours of
 * narration per month, and the only other record of that work is
 * audio_renditions, which cascades away with its book - so delete-and-
 * re-add used to reset the month. A ledger row has to outlive the chunk
 * it measured: deleting a book must not refund hours. Rows go only with
 * the user.
 *
 * Unique on the same key as a rendition, so re-narrating a passage
 * replaces its duration rather than adding to it.
 */
export const narrationUsage = pgTable(
  'narration_usage',
  {
    id: id(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    chunkId: text('chunk_id').notNull(),
    providerId: text('provider_id').notNull(),
    voiceId: text('voice_id').notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('narration_usage_key_uq').on(t.userId, t.chunkId, t.providerId, t.voiceId),
    index('narration_usage_user_created_idx').on(t.userId, t.createdAt),
  ],
)

/**
 * What a deleted account had narrated this month, keyed by a hash of the
 * Google account's stable id, with no foreign key to `user` so deleting the
 * account does not delete it. A new account on the same Google identity
 * starts the month where the old one stopped: deleting and signing up again
 * is not a way to reset the free allowance. Only the hash and a count are
 * kept; the row is meaningless after `window_start`'s month ends.
 */
export const departedAccounts = pgTable('departed_account', {
  identityHash: text('identity_hash').primaryKey(),
  windowStart: timestamp('window_start').notNull(),
  usedMs: bigint('used_ms', { mode: 'number' }).notNull(),
  deletedAt: timestamp('deleted_at').notNull().defaultNow(),
})

/** Book titles, not ids: the ids are gone with the books, and the banner says what they were called. */
export type CleanupSummary = {
  deletedBooks: string[]
  clearedAudio: string[]
  /** warned0At of the lapse this summary belongs to (ISO), so a partial run merges only into its own lapse. */
  lapse?: string
}

/** What the day-13 mail told the reader would go. */
export type AnnouncedPlan = { deleteBookIds: string[]; clearAudioBookIds: string[] }

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'paused' | 'canceled'

/**
 * One account's Paddle subscription, mirrored from verified webhooks and
 * written by nothing else: the client's word never makes anyone a Member.
 *
 * One row per user. A buyer who cancels and subscribes again replaces the
 * row, since only the current subscription matters to access. `lastEventAt`
 * is the occurredAt of the newest event applied, so a retry that arrives
 * late cannot undo a newer state. `lapsedAt` is when access last ended, set
 * on the first move into past_due, paused or canceled and cleared on return.
 */
export const subscriptions = pgTable('subscriptions', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  providerSubscriptionId: text('provider_subscription_id').notNull().unique(),
  providerCustomerId: text('provider_customer_id').notNull(),
  status: text('status').$type<SubscriptionStatus>().notNull(),
  interval: text('interval').$type<'month' | 'year'>().notNull(),
  currentPeriodEnd: timestamp('current_period_end'),
  scheduledChangeAction: text('scheduled_change_action'),
  scheduledChangeAt: timestamp('scheduled_change_at'),
  lapsedAt: timestamp('lapsed_at'),
  /**
   * When each lapse email actually went out (lib/billing/lapse.ts). Day
   * counting runs from warned0At, the first email sent, never from lapsedAt:
   * an account that lapsed before the job existed still gets its full notice.
   * A return to active clears all three, and warned13Plan with them.
   */
  warned0At: timestamp('warned_0_at'),
  warned7At: timestamp('warned_7_at'),
  warned13At: timestamp('warned_13_at'),
  /**
   * The books the day-13 mail announced, by id. The cleanup acts only on the
   * overlap of this and a fresh plan, so a book that was never named in a
   * mail is never deleted.
   */
  warned13Plan: jsonb('warned_13_plan').$type<AnnouncedPlan>(),
  /**
   * When the day-14 cleanup ran for THIS lapse. A non-null value takes the
   * row out of the job; a return to active clears it, so a later lapse is
   * warned and cleaned afresh.
   */
  cleanedAt: timestamp('cleaned_at'),
  /**
   * Titles of what the last cleanup removed, for the library banner. A
   * webhook never clears it (the banner outlives a resubscribe); the next
   * cleanup overwrites it.
   */
  cleanupSummary: jsonb('cleanup_summary').$type<CleanupSummary>(),
  /** When the reader dismissed the banner. */
  cleanupSeenAt: timestamp('cleanup_seen_at'),
  /** The currentPeriodEnd a yearly renewal reminder was last sent for. */
  renewalRemindedFor: timestamp('renewal_reminded_for'),
  lastEventAt: timestamp('last_event_at').notNull(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

/** Paddle delivers at least once; an id seen here is a repeat. */
export const paddleEvents = pgTable('paddle_events', {
  eventId: text('event_id').primaryKey(),
  receivedAt: timestamp('received_at').notNull().defaultNow(),
})

/** Apple Books' five, and the reader's to choose between. */
export type MarkColour = 'yellow' | 'green' | 'blue' | 'pink' | 'purple'

/** A wash over the words, a line under them, or both at once. */
export type MarkStyle = 'highlight' | 'underline' | 'both'

/**
 * A passage the reader marked, and whatever they wanted to say about it.
 *
 * Offsets into the CHUNK, not the chapter and not the rendered DOM. A
 * chunk's text is the one thing that survives re-chunking, a re-render,
 * a different voice and a different device - the same reason sentence
 * offsets live there.
 *
 * Scoped by userId as well as chunkId. The chunk already belongs to a
 * book that belongs to a user, but a highlight is read on almost every
 * page render, and a join is a place to forget the scope.
 */
export const highlights = pgTable(
  'highlights',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    chunkId: text('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    start: integer('start').notNull(),
    end: integer('end').notNull(),
    colour: text('colour').$type<MarkColour>().notNull().default('yellow'),
    style: text('style').$type<MarkStyle>().notNull().default('highlight'),
    /** What the reader had to say. The thing they come back for. */
    note: text('note'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('highlights_book_idx').on(t.userId, t.bookId)],
)

/**
 * A spot the reader marked to come back to. As many as they like per book.
 *
 * Kept against the text - a passage and a character offset into it - never
 * a page: the same bookmark has to land in the same words in Pages and in
 * Scroll, at any type size, on any device. Scoped by userId for the same
 * reason highlights are.
 */
export const bookmarks = pgTable(
  'bookmarks',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    chunkId: text('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    /** The first word of the bookmarked spot, as an offset into the chunk. */
    start: integer('start').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('bookmarks_book_idx').on(t.userId, t.bookId)],
)

export const playbackPositions = pgTable(
  'playback_positions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    chunkIndex: integer('chunk_index').notNull().default(0),
    offsetMs: integer('offset_ms').notNull().default(0),
    /**
     * The first word on the page the reader left, as a character offset into
     * the chunk. Set by the reading views, null when the audio saved the
     * place (it names a second, and a second names a sentence, not a word).
     *
     * The same anchor a bookmark keeps: a place in the text, so Scroll, a
     * single page and a spread all land on it whatever the width or size.
     */
    charOffset: integer('char_offset'),
    /**
     * Where the reader is, in words and minutes, as the page that saved it
     * already knew them.
     *
     * Denormalised deliberately. The shelf shows "Chapter 4, 12 min left"
     * for every book on it, and computing that properly means loading each
     * book's whole timeline - 1,300 rows a book - to render one line of
     * text per cover. The reading page has both numbers in hand at the
     * moment it saves, so it sends them.
     *
     * A hint, not a source of truth: regenerate in another voice and these
     * are briefly stale until the next save. The book page never reads
     * them.
     */
    chapterTitle: text('chapter_title'),
    remainingMs: integer('remaining_ms'),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] })],
)

/**
 * Pictures that came out of the EPUB: the cover, and anything the text refers
 * to.
 *
 * Keyed by the manifest href as well as the id, because that is the name the
 * chapter markup uses to refer to them - resolving "which picture is this
 * <img> pointing at" has to go through the same string the book itself used.
 *
 * Images live on disk under LOCAL_STORAGE_DIR/images, addressed by
 * storageKey, through the same getFileStorage() adapter cloud audio uses -
 * not the per-user AudioStorage that a browser-storage deployment leaves
 * null, because images are shared BOOK CONTENT rather than per-user
 * generated output and need a server-side store on every deployment. They
 * used to live in a `bytes` bytea column here instead: measured on this
 * database, that was 78% of its size, and every nightly backup carried that
 * weight. scripts/move-images-to-disk.mts backfilled storageKey for every
 * row written before the move, and the column is gone.
 */
export const bookImages = pgTable(
  'book_images',
  {
    id: id(),
    bookId: text('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    /** The manifest path, normalized the same way resolveHref normalizes it. */
    href: text('href').notNull(),
    mediaType: text('media_type').notNull(),
    /** Where the file lives under getFileStorage(). */
    storageKey: text('storage_key'),
    byteLength: integer('byte_length').notNull(),
    isCover: boolean('is_cover').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('book_images_book_idx').on(t.bookId),
    // One row per picture per book: an EPUB can reference the same file from
    // a dozen chapters, and storing it a dozen times would multiply the one
    // cost this design was chosen to keep small.
    unique('book_images_book_href_uq').on(t.bookId, t.href),
  ],
)

/**
 * Fixed-window request counters.
 *
 * Deliberately has no foreign key to `user`: the key may be a hashed IP
 * belonging to nobody signed in, and a limiter that cascades on user
 * deletion would lose its memory exactly when someone abusive deletes
 * their account.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    bucket: bigint('bucket', { mode: 'number' }).notNull(),
    count: integer('count').notNull().default(0),
    expiresAt: timestamp('expires_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.bucket] }),
    index('rate_limits_expiry_idx').on(t.expiresAt),
  ],
)

/**
 * One row per funnel event (lib/log/funnel.ts names them), written by the
 * funnel log sink so "how many per day over two weeks" has an answer that
 * outlives the 500-event ring and a restart.
 *
 * `bookId` has no foreign key on purpose: deleting a book must not erase
 * the history of the people who got that far with it. `userId` cascades,
 * as for every other row a user owns.
 *
 * The partial unique index is what makes the once-per-user events once per
 * user - the sink inserts with ON CONFLICT DO NOTHING and the database, not
 * the caller, decides whether it was the first. Its predicate names those
 * four events itself, so a fifth once-per-user event needs a migration.
 */
export const funnelEvents = pgTable(
  'funnel_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: text('book_id'),
    event: text('event').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('funnel_events_created_idx').on(t.createdAt),
    uniqueIndex('funnel_events_once_uq')
      .on(t.userId, t.event)
      .where(
        sql`${t.event} in ('funnel.first_passage_generated', 'funnel.first_play', 'funnel.played_2_minutes', 'funnel.second_book_uploaded')`,
      ),
  ],
)

export type Book = typeof books.$inferSelect
export type NewBook = typeof books.$inferInsert
export type Chapter = typeof chapters.$inferSelect
export type NewChapter = typeof chapters.$inferInsert
export type Chunk = typeof chunks.$inferSelect
export type NewChunk = typeof chunks.$inferInsert
export type BookImage = typeof bookImages.$inferSelect
export type NewBookImage = typeof bookImages.$inferInsert
