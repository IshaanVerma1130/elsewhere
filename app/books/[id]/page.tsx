import { Tour } from '@/components/tour/Tour'
import { tourPending } from '@/lib/tour/db'
import { defaultViewFor } from '@/lib/reader-view-db'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { requireUserIdOrRedirect } from '@/lib/auth'
import { coverIdsForBooks, getBookWithContent, imageIdsForBook } from '@/lib/pipeline/ingest'
import { bookProgress } from '@/lib/pipeline/synthesize'
import { ttsProviderId } from '@/lib/adapters'
import { defaultVoiceForProvider, GEMINI_VOICES } from '@/lib/adapters/tts/voices'
import { voicesForBook } from '@/lib/adapters/tts/engines'
import { unsavedBookVoice, voiceForLanguage } from '@/lib/player/default-voice'
import { detectBookLanguage } from '@/lib/text/book-language'
import { bookManifest } from '@/lib/player/manifest'
import { getPosition } from '@/lib/player/position'
import { ReaderWithHighlight } from '@/components/reader/ReaderWithHighlight'
import { FrontMatter } from '@/components/reader/FrontMatter'
import { listMarks } from '@/lib/reader/highlights'
import { listBookmarks } from '@/lib/reader/bookmarks'
import { SynthesisPanel } from '@/components/synthesis/SynthesisPanel'
import { FinishPanel } from '@/components/player/FinishPanel'
import { BookSession } from '@/components/player/ViewedBook'
import { LocalAudioProvider } from '@/components/player/LocalAudio'
import { ExportControls } from '@/components/export/ExportControls'
import { readingVars } from '@/lib/reading-settings'
import { readingSettingsFor } from '@/lib/reading-settings-db'
import { DeleteBook } from '@/components/library/DeleteBook'
import { ReaderChromeHost } from '@/components/reader/chrome/ReaderChromeHost'
import type { ReaderBlock } from '@/components/reader/ReaderPane'
import { clothOf, clothStyle } from '@/lib/cloth/swatches'
import { FormatNote } from '@/components/reader/FormatNote'
import { UpgradeFormatting } from '@/components/book/UpgradeFormatting'
import { BookFrame } from '@/components/library/OpenBook'
import { toContentsChapter, toPendingChapter, toReaderChapter, toReaderChunk, withImageIds } from '@/lib/reader/client-shape'
import { chapterAt, type ChapterStart } from '@/lib/reader/chapter-position'
import { chaptersShipped } from '@/lib/reader/lazy-chapters'
import { printedPages } from '@/lib/reader/page-count'

export const dynamic = 'force-dynamic'

/** A heading's words, sliced from the chunk that holds them. */
function chunkTextAt(
  chunks: { chapterId: string; charStart: number; charEnd: number; rawText: string }[],
  chapterId: string,
  start: number,
  end: number,
): string {
  const chunk = chunks.find((c) => c.chapterId === chapterId && c.charStart <= start && c.charEnd >= end)
  return chunk ? chunk.rawText.slice(start - chunk.charStart, end - chunk.charStart).trim() : ''
}

export default async function BookPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const userId = await requireUserIdOrRedirect()
  const t = await getTranslations('book')
  const { id } = await params
  // Everything that needs only the user and the book id starts now, beside
  // the book itself, rather than after it and the voice lookup: they were
  // three rounds to the database in a row, and the book page is the slowest
  // one there is. A 404 simply abandons them.
  const alongside = Promise.all([
    getPosition(userId, id),
    imageIdsForBook(userId, id),
    listMarks(userId, id),
    listBookmarks(userId, id),
    readingSettingsFor(userId),
    coverIdsForBooks(userId, [id]),
    tourPending(userId, 'reader'),
    tourPending(userId, 'themes'),
    tourPending(userId, 'studio'),
    defaultViewFor(userId).catch(() => null),
  ])
  // Handled now so a 404 leaves no rejection nobody is listening to; the
  // await below still throws it.
  alongside.catch(() => {})
  const content = await getBookWithContent(userId, id)
  if (!content) notFound()

  const { book, chapters, chunks, frontMatter, narratedChunkIds } = content
  // A book from before the reader kept each book's own markup: no chapter
  // has any. PDFs and comics never have it, and have nothing to upgrade.
  const upgradable = !book.format && ![...chapters, ...frontMatter.chapters].some((c) => c.html)

  // Reading progress needs the provider's id, not a provider: ttsProviderId
  // resolves it from configuration, so a brand-new user who hasn't visited
  // Settings yet sees real progress instead of an empty panel. The catch
  // stays as a belt-and-braces fallback so a progress query can never stop
  // the book itself from rendering.
  const providerId = ttsProviderId()
  /**
   * The voice everything on this page is rendered for.
   *
   * Progress and the manifest are both keyed by (provider, voice). While
   * the reader's choice lived only in their browser, every server render
   * here asked for the provider's DEFAULT - so a book generated in another
   * voice came back "0 of 1105 segments have audio" on every reload, with
   * the recordings sitting under a key nothing on the page looked up.
   */
  // What the book is written in, which decides the voices the studio lists.
  // Only a browser deployment has voices by language.
  const language = providerId === 'kokoro' ? detectBookLanguage(chunks.map((c) => c.rawText)) : null
  const bookVoiceId = await voiceForLanguage(userId, id, book.voiceId ?? (await unsavedBookVoice(userId, id, providerId)), language)
  // `providerId` is the deployment (it says which voices exist); audio is
  // keyed by the engine that made it, which in a browser deployment the
  // voice decides.
  const renditionProvider = ttsProviderId(process.env, bookVoiceId)
  // Reading progress needs the provider's id, not a provider: ttsProviderId
  // resolves it from configuration, so a brand-new user who hasn't visited
  // Settings yet sees real progress instead of an empty panel. The catch
  // stays as a belt-and-braces fallback so a progress query can never stop
  // the book itself from rendering. The voice must follow the provider:
  // renditions are keyed (chunkId, providerId, voiceId), so a Gemini voice
  // id against the kokoro provider joins to nothing and reports "0 of 448"
  // forever.
  const [progress, manifest, [position, imageIds, marks, bookmarkRows, reading, covers, tour, themesTour, studioTour, defaultView]] =
    await Promise.all([
      bookProgress(userId, id, renditionProvider, bookVoiceId).catch(() => ({
        total: narratedChunkIds.length,
        ready: 0,
        failed: 0,
        status: book.status,
      })),
      bookManifest(userId, id, renditionProvider, bookVoiceId),
      alongside,
    ])

  // Resolved here rather than in the reader: chapter blocks hold hrefs
  // because that is the name the BOOK uses, and the reader needs ids because
  // that is what the serving route answers to.
  //
  // Only for the chapters the page ships whole - see below.
  const blocksByChapter = new Map<string, ReaderBlock[]>()
  const addBlocks = (chapter: (typeof chapters)[number]) => blocksByChapter.set(chapter.id, withImageIds(chapter.blocks, imageIds))

  // The book as the page indicator counts it: each chapter's length and
  // its headings, by offset into its text.
  const chapterChars = new Map<string, number>()
  const chunkChapter = new Map(chunks.map((c) => [c.id, c.chapterId]))
  for (const chunk of chunks) chapterChars.set(chunk.chapterId, Math.max(chapterChars.get(chunk.chapterId) ?? 0, chunk.charEnd))
  const outline = chapters.map((c) => ({
    id: c.id,
    index: c.index,
    title: c.title,
    chars: chapterChars.get(c.id) ?? 0,
    headings: c.blocks
      .filter((b) => b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3')
      .slice(0, 200)
      .map((b) => ({ at: b.start, text: (chunkTextAt(chunks, c.id, b.start, b.end) || c.title).slice(0, 120) })),
    // A PDF's printed pages, for "go to page"; other books have none.
    ...printedPages(c.blocks),
  }))

  // Chapter boundaries as start indexes, so the running head can name the
  // chapter the reader is actually in without shipping a title per chunk.
  const chapterTitles = new Map(chapters.map((c) => [c.id, c.title]))
  const starts: ChapterStart[] = []
  let seen: string | null = null
  for (const chunk of chunks) {
    if (chunk.chapterId !== seen) {
      seen = chunk.chapterId
      starts.push({
        startIndex: chunk.index,
        chapterId: chunk.chapterId,
        title: chapterTitles.get(chunk.chapterId) ?? '',
      })
    }
  }

  // The book ships whole only around the saved place. The rest is a place in
  // the scroll (its length) until the reader comes near it, and the browser
  // fetches it then (hooks/useLazyChapters.ts): the whole of a long book in
  // this page was megabytes the reader had to receive before it could start.
  const shipped = chaptersShipped({
    order: chapters.map((c) => c.id),
    chapterChars,
    savedChapterId: chapterAt(starts, position.chunkIndex)?.chapterId ?? null,
    markedChapterIds: new Set(
      marks.flatMap((m) => {
        const chapterId = chunkChapter.get(m.chunkId)
        return chapterId ? [chapterId] : []
      }),
    ),
  })
  for (const chapter of [...chapters.filter((c) => shipped.has(c.id)), ...frontMatter.chapters]) addBlocks(chapter)
  const readerChapters = chapters.map((c) => (shipped.has(c.id) ? toReaderChapter(c) : toPendingChapter(c, chapterChars.get(c.id) ?? 0)))
  const readerChunks = chunks.filter((c) => shipped.has(c.chapterId)).map(toReaderChunk)

  // The voice everything on this page was rendered with, by display
  // name rather than the raw id the catalogue keys renditions by - the
  // finish panel names the voice the way the selector does, not the way
  // storage does.
  const voiceCatalogue = providerId === 'kokoro' ? voicesForBook(bookVoiceId, language) : GEMINI_VOICES
  const voiceName = voiceCatalogue.find((v) => v.id === bookVoiceId)?.name ?? bookVoiceId

  // The book's total narrated length, from the same manifest the head and
  // the transport already loaded - a chunk with no rendition yet counts as
  // zero rather than throwing off the sum. Partial for a partly-generated
  // book is fine: the panel only opens once the last passage has actually
  // played, so by then this book plainly is not partial.
  // Highlights and bookmarks per chapter, for the narration range: a
  // chapter that moves into the Opening pages keeps them saved but no longer
  // shows them, and the reader should be told before it happens.
  const chapterOfChunk = new Map([...chunks, ...frontMatter.chunks].map((c) => [c.id, c.chapterId]))
  const markedIn = new Map<string, number>()
  for (const row of [...marks, ...bookmarkRows]) {
    const chapterId = chapterOfChunk.get(row.chunkId)
    if (chapterId) markedIn.set(chapterId, (markedIn.get(chapterId) ?? 0) + 1)
  }

  const narrationMs = manifest.reduce((sum, entry) => sum + (entry.durationMs ?? 0), 0)

  return (
    // What this page's book is, and where it stands relative to the
    // transport: the transport lives in the root layout and may be carrying a
    // different book. Also the one shared copy of what audio exists, so the
    // running head, the reader and the transport can never disagree about it.
    <BookSession
      key={id}
      bookId={id}
      providerId={providerId}
      title={book.title}
      author={book.author ?? null}
      coverId={covers.get(id) ?? null}
      chapterStarts={starts}
      entries={manifest}
      voiceId={bookVoiceId}
      position={position}
    >
      {/*
        What this browser is holding, shared by the four surfaces that need
        it: the transport resolves its sources from it, the reader overlays
        it onto the timeline, export reads its bytes, and the generation
        panel writes to it. A store object cannot be threaded down from a
        server component at all, so this is the only channel.
      */}
      <LocalAudioProvider
        // Every book may hold local audio now: a device book's own copy, or
        // a cloud book's passages still in transit to the server. The old
        // deployment-wide flag decided this once; now every book can.
        enabled
        bookId={id}
        providerId={providerId}
        fallbackVoiceId={bookVoiceId}
      >
      {/*
        The reading page is the book. A faint running head is all that
        stays; the bar (desktop) or the round menu (phone) brings Contents,
        Notes, Themes & settings and Audio when asked for.
      */}
      <BookFrame />
      <ReaderChromeHost
        bookId={id}
        title={book.title}
        // The contents list needs no chapter's markup or structure.
        chapters={chapters.map(toContentsChapter)}
        starts={starts}
        meta={{ title: book.title, author: book.author }}
        reading={reading}
        outline={outline}
        cloth={clothOf(book)}
        openingPages={frontMatter.chapters.length > 0}
        foldedPages={frontMatter.chapters.flatMap((c) => c.blocks.flatMap((b) => b.pages ?? []))}
        upgradeBookId={upgradable ? id : undefined}
        themesTour={themesTour}
        defaultView={defaultView}
        bookmarks={bookmarkRows.map((b) => ({ id: b.id, chunkId: b.chunkId, start: b.start, createdAt: b.createdAt.toISOString() }))}
      />

      {/*
        pb-40: the player floats over the text rather than displacing it, so
        the last paragraph of the book needs room to clear it.
      */}
      {/* Bound in the book's cloth: the ribbon and anything else that marks
          this book's place take its colour. */}
      <main
        data-book-main
        className="cloth mx-auto max-w-[96rem] px-5 pb-40 pt-16 sm:px-10"
        style={clothStyle(clothOf(book)) as React.CSSProperties}
      >
        {/*
          Mounted for the Audio Studio and the handle the bar, the menu and
          the player open it through - but with no strip on the page: its
          notices are said inside the Studio.
        */}
        <SynthesisPanel
          bookId={id}
          userId={userId}
          chunkIds={narratedChunkIds}
          initialProgress={progress}
          providerId={providerId}
          initialVoiceId={bookVoiceId}
          language={language}
          chapterStarts={starts}
          chapters={chapters.map((c) => ({ id: c.id, title: c.title, depth: c.depth }))}
          bookTitle={book.title}
          strip={false}
          studioTour={studioTour}
          unnarratable={book.format === 'cbz' ? t('page.unnarratable') : null}
          formatNote={
            book.format === 'pdf'
              ? t('page.pdfNote')
              : null
          }
          formattingNode={upgradable ? <UpgradeFormatting bookId={id} /> : null}
          narration={
            book.format === 'cbz'
              ? undefined
              : {
                  bookId: id,
                  chapters: [...frontMatter.chapters, ...chapters]
                    .sort((a, b) => a.index - b.index)
                    .map((c) => ({ id: c.id, title: c.title, depth: c.depth, matter: c.matter, marked: markedIn.get(c.id) ?? 0 })),
                }
          }
          exportNode={
            <ExportControls
              layout="buttons"
              meta={{ title: book.title, author: book.author }}
              chapters={chapters.map((c) => ({ chapterId: c.id, title: c.title }))}
              fallback={[]}
              starts={starts}
            />
          }
          deleteBookNode={
            <DeleteBook
              bookId={id}
              title={book.title}
              generatedCount={progress.ready}
              totalCount={progress.total}
            />
          }
        />

        {/* Fades up, never slides: the reading plane does not move. */}
        <div id="reading-root" data-tour="reading" className="m-fade m-delay-1" style={readingVars(reading) as React.CSSProperties}>
          {/* On the text's own measure, so its opener lines up with the prose. */}
          <div data-front-matter="" className="mx-auto max-w-[var(--reading-measure,68ch)] text-[length:var(--reading-size,1.1875rem)]">
            {book.format ? <FormatNote format={book.format} notice={book.notice} /> : null}
            <FrontMatter
              chapters={frontMatter.chapters.map(toReaderChapter)}
              chunks={frontMatter.chunks.map(toReaderChunk)}
              blocksByChapter={blocksByChapter}
              bookId={id}
              narrationEndId={chapters.filter((c) => c.matter === 'body').at(-1)?.id ?? null}
            />
          </div>
          <ReaderWithHighlight
            chapters={readerChapters}
            chunks={readerChunks}
            blocksByChapter={blocksByChapter}
            marks={marks}
            imageIds={imageIds}
            bookCss={book.css}
            zoomImages={book.format !== 'cbz'}
          />
        </div>
      </main>

      <FinishPanel
        bookId={id}
        meta={{ title: book.title, author: book.author }}
        starts={starts}
        voiceName={voiceName}
        narrationMs={narrationMs}
        alreadyFinished={book.finishedAt !== null}
      />
      {/* Then on into the Aa and Audio panels, opened for it, for any not toured yet. */}
      <Tour name="reader" pending={tour} then={[...(themesTour ? (['themes'] as const) : []), ...(studioTour ? (['studio'] as const) : [])]} />
      </LocalAudioProvider>
    </BookSession>
  )
}
