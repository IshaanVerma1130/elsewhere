import { StrictMode } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ReaderPane, READER_BODY_REM, READER_HEADING_RATIO } from '../ReaderPane'
import { READING_SIZES } from '@/lib/reading-settings'
import { useReaderStore } from '@/stores/readerStore'

const chapters = [
  { id: 'ch1', index: 0, title: 'One' },
  { id: 'ch2', index: 1, title: 'Two' },
]

const chunks = [
  { id: 'k1', chapterId: 'ch1', index: 0, rawText: 'First segment.' },
  { id: 'k2', chapterId: 'ch1', index: 1, rawText: 'Second segment.' },
  { id: 'k3', chapterId: 'ch2', index: 2, rawText: 'Third segment.' },
]

describe('ReaderPane', () => {
  it('does not print the contents-list title over the book\'s own heading', () => {
    // This assertion used to be its opposite. Printing the nav title above
    // the text produced the same words twice - once as our heading, once as
    // the book's own, which arrived flattened into ordinary prose. The
    // contents list in the margin is where a title belongs.
    render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(screen.queryByRole('heading', { name: 'One' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Two' })).toBeNull()
  })

  it('renders every chunk under its chapter', () => {
    const { container } = render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(container.querySelectorAll('[data-chunk-index]')).toHaveLength(3)
    expect(screen.getByText('Third segment.')).toBeDefined()
  })

  it('gives each chunk a stable id for scroll targeting', () => {
    const { container } = render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(container.querySelector('#chunk-2')?.textContent).toBe('Third segment.')
  })

  it('always displays rawText, even when normalizedText is present', () => {
    // normalizedText is the TTS-oriented expansion sent to the provider
    // ("Dr." -> "Doctor", "$5" -> "5 dollars") - not what a reader should
    // see, and not the string sentenceOffsets were computed against, so
    // showing it here would both look wrong and desync the highlight from
    // the text.
    // Built through a variable, not an inline literal: ReaderChunk no longer
    // declares normalizedText (it's dead - ChunkSentences never reads it),
    // but the real chunk objects the reader page passes down still carry it
    // at runtime (it comes straight off the DB row), so the component must
    // keep ignoring it rather than erroring or displaying it.
    const chunkWithNormalizedText = { ...chunks[0], normalizedText: 'Normalized segment.' }
    render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={[chunkWithNormalizedText]}
      />,
    )
    expect(screen.getByText('First segment.')).toBeDefined()
    expect(screen.queryByText('Normalized segment.')).toBeNull()
  })

  it('shows an empty state when there are no chunks', () => {
    render(<ReaderPane chapters={[]} chunks={[]} />)
    expect(screen.getByText(/no text/i)).toBeDefined()
  })

  it('preserves paragraph breaks by applying whitespace-pre-line', () => {
    const paragraphChunk = {
      id: 'k4',
      chapterId: 'ch1',
      index: 0,
      rawText: 'First paragraph.\n\nSecond paragraph.',
    }
    const { container } = render(
      <ReaderPane chapters={[chapters[0]]} chunks={[paragraphChunk]} />,
    )
    // On the paragraph, not the piece inside it: the line breaks belong
    // to the block, and a chunk is a span within one.
    const rendered = container.querySelector('#chunk-0')?.closest('p')
    expect(rendered?.className.split(' ')).toContain('whitespace-pre-line')
  })
})

describe('ReaderPane sentence highlighting', () => {
  const hlChapters = [{ id: 'ch0', index: 0, title: 'One' }]
  const hlChunks = [
    {
      id: 'c0', chapterId: 'ch0', index: 0,
      rawText: 'First sentence. Second sentence.',
      sentenceOffsets: [{ start: 0, end: 16 }, { start: 16, end: 32 }],
    },
  ]

  it('marks the active sentence, and only it', () => {
    // Every sentence used to get a span whether or not it was being read.
    // Now the marker exists only where the narration actually is, which is
    // both less markup and a clearer signal for the follow-scroll.
    render(
      <ReaderPane
        chapters={hlChapters} chunks={hlChunks}
        activeChunkIndex={0} activeSentence={1}
      />,
    )
    const marks = screen.getAllByTestId('sentence')
    expect(marks).toHaveLength(1)
    expect(marks[0]).toHaveAttribute('data-active', 'true')
    expect(marks[0].textContent).toBe('Second sentence.')
  })

  it('marks nothing when the chunk is not the active one', () => {
    render(
      <ReaderPane
        chapters={hlChapters} chunks={hlChunks}
        activeChunkIndex={5} activeSentence={1}
      />,
    )
    expect(screen.queryByTestId('sentence')).toBeNull()
  })

  it('renders every character of a chunk, marked or not', () => {
    // The property that matters is that splitting on offsets never drops the
    // text between them - measured on the real book, a naive version lost
    // text in 398 of 400 chunks.
    const { container } = render(
      <ReaderPane chapters={hlChapters} chunks={hlChunks} activeChunkIndex={0} activeSentence={0} />,
    )
    expect(container.querySelector('p')?.textContent).toBe('First sentence. Second sentence.')
  })
})

describe('ReaderPane text fidelity', () => {
  // The property that actually matters: whatever gets rendered for a chunk,
  // concatenated, must reproduce rawText exactly - character for character,
  // whitespace included. sentenceOffsets do NOT tile the text (the
  // segmenter trims whitespace off each sentence), so a real chunk has gaps
  // between offsets holding paragraph breaks and the like; dropping them
  // silently ate text on 398 of 400 chunks in the real book.
  it('reproduces rawText exactly, including the gap between sentences', () => {
    const gapChunk = {
      id: 'g0',
      chapterId: 'ch0',
      index: 0,
      rawText: 'One two.\n\nThree four.',
      sentenceOffsets: [
        { start: 0, end: 8 },
        { start: 10, end: 21 },
      ],
    }
    const { container } = render(
      <ReaderPane
        chapters={[{ id: 'ch0', index: 0, title: 'One' }]}
        chunks={[gapChunk]}
        activeChunkIndex={0}
        activeSentence={0}
      />,
    )
    expect(container.querySelector('#chunk-0')?.textContent).toBe(gapChunk.rawText)
  })

  it('slices rawText, not a longer normalizedText, so the offsets stay aligned', () => {
    // sentenceOffsets are computed at ingest against rawText, before
    // normalization exists. RulesNormalizer is length-increasing
    // ("Dr." -> "Doctor"), so if normalizedText were ever sliced with these
    // offsets, they would land short/mid-word and lose the tail of the
    // chunk. rawText is both what a reader should see and the only string
    // these offsets are valid against.
    const rawText = 'Dr. Smith arrived.'
    const expandedChunk = {
      id: 'g1',
      chapterId: 'ch0',
      index: 0,
      rawText,
      normalizedText: 'Doctor Smith arrived, having traveled far.',
      sentenceOffsets: [{ start: 0, end: rawText.length }],
    }
    const { container } = render(
      <ReaderPane
        chapters={[{ id: 'ch0', index: 0, title: 'One' }]}
        chunks={[expandedChunk]}
        activeChunkIndex={0}
        activeSentence={0}
      />,
    )
    expect(container.querySelector('#chunk-0')?.textContent).toBe(rawText)
  })
})

describe('ReaderPane structure', () => {
  // "Title" 0-5, "One two." 7-15
  const CHAPTER = 'Title\n\nOne two.'
  const structured = [
    { id: 'k1', chapterId: 'ch1', index: 0, rawText: CHAPTER, charStart: 0, charEnd: 15 },
  ]
  const render1 = (blocks: Parameters<typeof ReaderPane>[0]['blocksByChapter'] extends
    | Map<string, infer B>
    | undefined
    ? B
    : never) =>
    render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={structured}
        blocksByChapter={new Map([['ch1', blocks]])}
      />,
    )

  it('renders the book\'s own heading as a heading, not as prose', () => {
    // The duplication in the reported screenshot: the book already contains
    // its headings, and flattening them into paragraphs is what forced a
    // second synthesised title above them.
    const { container } = render1([
      { kind: 'h1', start: 0, end: 5, marks: [] },
      { kind: 'p', start: 7, end: 15, marks: [] },
    ])
    expect(container.querySelector('h2')?.textContent).toBe('Title')
    expect(container.querySelector('p')?.textContent).toBe('One two.')
  })

  it('never prints the contents-list title above the text', () => {
    // chapters[0].title is 'One'; the chapter's own text says 'Title'.
    const { container } = render1([{ kind: 'p', start: 0, end: 5, marks: [] }])
    expect(container.textContent).not.toContain('One two.')
    expect(container.querySelectorAll('h2, h3, h4')).toHaveLength(0)
  })

  it('distinguishes the heading levels visually', () => {
    const { container } = render1([
      { kind: 'h1', start: 0, end: 5, marks: [] },
      { kind: 'h2', start: 7, end: 15, marks: [] },
    ])
    expect(container.querySelector('h2')).not.toBeNull()
    expect(container.querySelector('h3')).not.toBeNull()
  })

  it('gathers consecutive items into one list', () => {
    // A bulleted list is a list, not a column of unrelated paragraphs.
    const { container } = render1([
      { kind: 'li', start: 0, end: 5, marks: [] },
      { kind: 'li', start: 7, end: 15, marks: [] },
    ])
    expect(container.querySelectorAll('ul')).toHaveLength(1)
    expect(container.querySelectorAll('li')).toHaveLength(2)
  })

  it('remembers a numbered list was numbered', () => {
    const { container } = render1([
      { kind: 'li', start: 0, end: 5, marks: [], ordered: true },
      { kind: 'li', start: 7, end: 15, marks: [], ordered: true },
    ])
    expect(container.querySelectorAll('ol')).toHaveLength(1)
    expect(container.querySelectorAll('ul')).toHaveLength(0)
  })

  it('renders a rule and a blockquote as themselves', () => {
    const { container } = render1([
      { kind: 'blockquote', start: 0, end: 5, marks: [] },
      { kind: 'hr', start: 6, end: 6, marks: [] },
    ])
    expect(container.querySelector('blockquote')?.textContent).toBe('Title')
    expect(container.querySelector('hr')).not.toBeNull()
  })

  it('applies the emphasis the book asked for', () => {
    const { container } = render1([
      { kind: 'p', start: 7, end: 15, marks: [{ start: 0, end: 3, kind: 'strong' }] },
    ])
    const bold = [...container.querySelectorAll('span')].find((n) =>
      n.className.includes('font-semibold'),
    )
    expect(bold?.textContent).toBe('One')
  })

  it('renders a picture where the book put it', () => {
    const { container } = render1([
      { kind: 'p', start: 0, end: 5, marks: [] },
      { kind: 'figure', start: 6, end: 6, marks: [], imageId: 'img-a' },
      { kind: 'p', start: 7, end: 15, marks: [] },
    ])
    const order = [...container.querySelectorAll('p, img')].map((n) => n.tagName.toLowerCase())
    expect(order).toEqual(['p', 'img', 'p'])
    expect(container.querySelector('img')).toHaveAttribute('src', '/api/images/img-a')
  })

  describe('a figure and its caption', () => {
    // The shape A Complete Guide To Volume Price Analysis stored: a print
    // layout put the picture at the top of a page, mid-paragraph, and its
    // caption after the paragraph's tail - so the caption rendered as a stray
    // line of prose a paragraph below its own picture.
    const parts = [
      'It takes effort.',
      '',
      'has been a large change.',
      'Fig 4.11 Narrow Spread Candle, Low Volume',
      'Fig 4.11 is an example of low volume.',
    ]
    const text = parts.join('\n\n')
    const at = (i: number) => parts.slice(0, i).reduce((n, p) => n + p.length + 2, 0)
    const blocks = [
      { kind: 'p' as const, start: at(0), end: at(0) + parts[0].length, marks: [] },
      { kind: 'figure' as const, start: at(2), end: at(2), marks: [], imageId: 'img-411' },
      { kind: 'p' as const, start: at(2), end: at(2) + parts[2].length, marks: [] },
      {
        kind: 'p' as const,
        start: at(3),
        end: at(3) + parts[3].length,
        marks: [{ start: 0, end: 8, kind: 'strong' as const }],
      },
      { kind: 'p' as const, start: at(4), end: at(4) + parts[4].length, marks: [] },
    ]
    const onJump = vi.fn()
    const renderFigure = () =>
      render(
        <ReaderPane
          chapters={[chapters[0]]}
          chunks={[{ id: 'k1', chapterId: 'ch1', index: 0, rawText: text, charStart: 0, charEnd: text.length }]}
          blocksByChapter={new Map([['ch1', blocks]])}
          onJumpToChunk={onJump}
          playableChunkIndexes={new Set([0])}
        />,
      )

    it('sets the caption under its picture, not where the print layout left it', () => {
      const { container } = renderFigure()
      const figure = container.querySelector('figure')
      expect(figure?.querySelector('img')).toHaveAttribute('src', '/api/images/img-411')
      expect(figure?.querySelector('figcaption')?.textContent).toBe(parts[3])
      const prose = [...container.querySelectorAll('p')].map((p) => p.textContent)
      expect(prose).not.toContain(parts[3])
    })

    it('links the prose that names the figure to it, without playing the passage', () => {
      // "Fig 4.11 is an example..." opens like a caption and is not one; it
      // is the paragraph that should point at the picture.
      const { container } = renderFigure()
      const link = container.querySelector('p a[data-figure-ref]')
      expect(link?.textContent).toBe('Fig 4.11')
      expect(link).toHaveAttribute('href', `#${container.querySelector('figure')?.id}`)
      fireEvent.click(link!)
      expect(onJump).not.toHaveBeenCalled()
    })
  })

  it('sets a code listing as printed, in a pre, not as prose', () => {
    const { container } = render1([
      { kind: 'p', start: 0, end: 5, marks: [] },
      { kind: 'code', start: 7, end: 15, marks: [], code: 'if x:\n    go()' },
    ])
    expect(container.querySelector('pre code')?.textContent).toBe('if x:\n    go()')
  })

  it('makes a web address in the prose a link that opens a new tab, without playing the passage', () => {
    const text = 'Visit https://example.com/notes for more.'
    const onJump = vi.fn()
    const { container } = render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={[{ id: 'k1', chapterId: 'ch1', index: 0, rawText: text, charStart: 0, charEnd: text.length }]}
        blocksByChapter={new Map([['ch1', [{ kind: 'p' as const, start: 0, end: text.length, marks: [] }]]])}
        onJumpToChunk={onJump}
        playableChunkIndexes={new Set([0])}
      />,
    )
    const link = container.querySelector('p a[data-external-link]')
    expect(link?.textContent).toBe('https://example.com/notes')
    expect(link).toHaveAttribute('href', 'https://example.com/notes')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow')
    fireEvent.click(link!)
    expect(onJump).not.toHaveBeenCalled()
  })

  it('sets a footnote number raised and small-caps text in small caps', () => {
    const { container } = render1([
      { kind: 'p', start: 0, end: 5, marks: [{ start: 0, end: 5, kind: 'smallcaps' }] },
      { kind: 'p', start: 7, end: 15, marks: [{ start: 4, end: 7, kind: 'sup' }] },
    ])
    expect(container.querySelector('span[class*="small-caps"]')?.textContent).toBe('Title')
    expect(container.querySelector('span[class*="align-super"]')?.textContent).toBe('two')
  })

  it('breaks a line where the book did, and right-sets a line the book right-set', () => {
    const { container } = render1([
      { kind: 'p', start: 0, end: 5, marks: [], align: 'right' },
      { kind: 'p', start: 7, end: 15, marks: [{ start: 3, end: 4, kind: 'br' }] },
    ])
    const [first, second] = [...container.querySelectorAll('p')]
    expect(first.className).toContain('text-right')
    expect(second.querySelectorAll('br')).toHaveLength(1)
    expect(second.textContent).toBe('One two.')
  })

  it('sets a sidebar on its panel and a definition in from its term', () => {
    const { container } = render1([
      { kind: 'p', start: 0, end: 5, marks: [], boxed: true },
      { kind: 'p', start: 7, end: 15, marks: [], indent: true },
    ])
    expect(container.querySelector('[data-boxed] p')?.textContent).toBe('Title')
    expect([...container.querySelectorAll('p')].find((p) => p.textContent === 'One two.')?.className).toContain('pl-6')
  })

  it('draws a formula where its words start, and keeps the words in the page out of sight', () => {
    const { container } = render1([
      { kind: 'p', start: 0, end: 5, marks: [] },
      { kind: 'p', start: 7, end: 15, marks: [], maths: [{ start: 4, end: 7, mathml: '<math><mi>t</mi></math>' }] },
    ])
    const p = [...container.querySelectorAll('p')].find((el) => el.querySelector('[data-math]'))!
    // The page's text is unchanged, so offsets into it still hold.
    expect(p.textContent).toBe('One two.')
    expect(p.querySelector('.sr-only')?.textContent).toBe('two')
    expect(p.querySelectorAll('[data-math]')).toHaveLength(1)
  })

  it('opens a book note from its marker, without the marker joining the text or playing the passage', () => {
    const text = 'Walk to the shore today.'
    const onJump = vi.fn()
    const { container } = render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={[{ id: 'k1', chapterId: 'ch1', index: 0, rawText: text, charStart: 0, charEnd: text.length }]}
        blocksByChapter={
          new Map([['ch1', [{ kind: 'p' as const, start: 0, end: text.length, marks: [], notes: [{ at: 17, label: '1', text: 'The old harbour.' }] }]]])
        }
        onJumpToChunk={onJump}
        playableChunkIndexes={new Set([0])}
      />,
    )
    const p = container.querySelector('p')!
    // The marker is drawn, not written: offsets into the text still hold.
    expect(p.textContent).toBe(text)
    const marker = screen.getByRole('button', { name: 'Note 1' })
    expect(marker.previousSibling?.textContent).toBe('Walk to the shore')
    fireEvent.click(marker)
    expect(screen.getByRole('note')).toHaveTextContent('The old harbour.')
    expect(onJump).not.toHaveBeenCalled()
  })

  it('follows a link into the book to its passage, without playing the one it sits in', () => {
    const text = 'See the next chapter now.'
    const onJump = vi.fn()
    const { container } = render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={[{ id: 'k1', chapterId: 'ch1', index: 0, rawText: text, charStart: 0, charEnd: text.length }]}
        blocksByChapter={
          new Map([['ch1', [{ kind: 'p' as const, start: 0, end: text.length, marks: [], links: [{ start: 4, end: 20, chapter: 0, at: 0 }] }]]])
        }
        onJumpToChunk={onJump}
        playableChunkIndexes={new Set([0])}
      />,
    )
    const link = container.querySelector('a[data-book-link]')!
    expect(link.textContent).toBe('the next chapter')
    fireEvent.click(link)
    expect(onJump).not.toHaveBeenCalled()
    expect(useReaderStore.getState().following).toBe(false)
  })

  it('omits a figure whose picture the book never shipped', () => {
    const { container } = render1([
      { kind: 'figure', start: 0, end: 0, marks: [], imageId: null },
    ])
    expect(container.querySelector('img')).toBeNull()
  })

  it('falls back to plain paragraphs for a book with no structure stored', () => {
    // Anything ingested before blocks existed. Rendering only what blocks
    // cover would show those books a blank page.
    const { container } = render(<ReaderPane chapters={[chapters[0]]} chunks={structured} />)
    expect(container.textContent).toContain('One two.')
    expect(container.querySelectorAll('p')).toHaveLength(1)
  })

  it('keeps one scroll target per chunk even when it spans several blocks', () => {
    // The transport resolves "scroll to what is being read" by id, and a
    // chunk covering a run of list items would otherwise emit it repeatedly.
    const { container } = render1([
      { kind: 'li', start: 0, end: 5, marks: [] },
      { kind: 'li', start: 7, end: 15, marks: [] },
    ])
    expect(container.querySelectorAll('#chunk-0')).toHaveLength(1)
  })

  it('marks the narrated sentence inside whatever block it lands in', () => {
    const withSentences = [
      {
        ...structured[0],
        sentenceOffsets: [
          { start: 0, end: 5 },
          { start: 7, end: 15 },
        ],
      },
    ]
    const { container } = render(
      <ReaderPane
        chapters={[chapters[0]]}
        chunks={withSentences}
        activeChunkIndex={0}
        activeSentence={1}
        blocksByChapter={
          new Map([
            [
              'ch1',
              [
                { kind: 'h1' as const, start: 0, end: 5, marks: [] },
                { kind: 'p' as const, start: 7, end: 15, marks: [] },
              ],
            ],
          ])
        }
      />,
    )
    const active = container.querySelector('[data-testid="sentence"][data-active="true"]')
    expect(active?.textContent).toBe('One two.')
    // And it is inside the paragraph, not the heading.
    expect(active?.closest('p')).not.toBeNull()
  })

  it('keeps every heading above its prose at every reading size', () => {
    // A fixed 1.3125rem h3 would sit below Large's 1.375rem body.
    for (const body of Object.values(READING_SIZES)) {
      expect(body * READER_HEADING_RATIO.h3).toBeGreaterThan(body)
      expect(body * READER_HEADING_RATIO.h2).toBeGreaterThan(body * READER_HEADING_RATIO.h3)
      expect(body * READER_HEADING_RATIO.h1).toBeGreaterThan(body * READER_HEADING_RATIO.h2)
    }
  })
})

describe('apparatus the book closes with', () => {
  it('is read like any other page, but offers nothing to play', () => {
    // Back matter is in the running text and in the sidebar on purpose -
    // an index or an acknowledgments page is a real page. It is only
    // never NARRATED - the pipeline does not generate audio for it - so
    // nothing in it is ever offered to listen from.
    const chapters = [
      { id: 'c1', index: 0, title: '1. Beginning' },
      { id: 'idx', index: 1, title: 'Index', matter: 'back' as const },
    ]
    const chunks = [
      { id: 'k1', chapterId: 'c1', index: 0, rawText: 'The book itself.' },
      { id: 'k2', chapterId: 'idx', index: 1, rawText: 'Alligator, 214' },
    ]
    const { container } = render(
      <ReaderPane
        chapters={chapters}
        chunks={chunks}
        blocksByChapter={
          new Map([
            ['c1', [{ kind: 'p' as const, start: 0, end: 16, marks: [] }]],
            ['idx', [{ kind: 'p' as const, start: 0, end: 14, marks: [] }]],
          ])
        }
        onJumpToChunk={() => {}}
        playableChunkIndexes={new Set([0])}
      />,
    )

    expect(screen.getByText(/Alligator, 214/)).toBeDefined()
    const bar = (index: number) =>
      container.querySelector(`[data-chunk-index="${index}"] [data-chunk-bar]`)
    expect(bar(0)).not.toBeNull()
    expect(bar(1)).toBeNull()
  })
})

describe('text the book can contain but the column cannot', () => {
  it('wraps a URL rather than pushing the page sideways', () => {
    // Addresses now survive cleanup and reach the page, which is the point -
    // but an unbroken 90-character token has no break opportunity in it, so
    // without this it widens the reading column and the whole document
    // scrolls sideways on a phone.
    const url = 'https://www.stockcharts.com/some/very/long/path/that/never/breaks/anywhere?query=1'
    const text = `See ${url} for the chart.`
    const { container } = render(
      <ReaderPane
        chapters={[{ id: 'c1', index: 0, title: 'One' }]}
        chunks={[{ id: 'k1', chapterId: 'c1', index: 0, rawText: text }]}
      />,
    )
    const p = container.querySelector('p')
    expect(p?.textContent).toContain(url)
    expect(p?.className).toContain('break-words')
  })
})

describe('clicking a passage to listen from it', () => {
  const chapters = [{ id: 'c1', index: 0, title: 'One' }]
  // Chunk 1 runs across two paragraphs, which is the case the hover state
  // has to get right.
  const text = 'First passage.\n\nSecond starts here\n\nand finishes here.'
  const chunks = [
    { id: 'k0', chapterId: 'c1', index: 0, rawText: 'First passage.', charStart: 0, charEnd: 14 },
    { id: 'k1', chapterId: 'c1', index: 1, rawText: 'Second starts here\n\nand finishes here.', charStart: 16, charEnd: text.length },
  ]
  const blocks = new Map([
    ['c1', [
      { kind: 'p' as const, start: 0, end: 14, marks: [] },
      { kind: 'p' as const, start: 16, end: 34, marks: [] },
      { kind: 'p' as const, start: 36, end: text.length, marks: [] },
    ]],
  ])

  const setup = (playable: number[] = [0, 1]) => {
    const onJumpToChunk = vi.fn()
    const r = render(
      <ReaderPane
        chapters={chapters}
        chunks={chunks}
        blocksByChapter={blocks}
        onJumpToChunk={onJumpToChunk}
        playableChunkIndexes={new Set(playable)}
      />,
    )
    return { ...r, onJumpToChunk }
  }

  const spansFor = (container: HTMLElement, index: number) =>
    Array.from(container.querySelectorAll(`[data-chunk-index="${index}"]`))

  it('listens from the passage that was clicked', () => {
    const { container, onJumpToChunk } = setup()
    fireEvent.click(spansFor(container, 1)[0])
    expect(onJumpToChunk).toHaveBeenCalledWith(1, 0, { x: 0, y: 0 })
  })

  it('listens from the PART of the passage that was clicked', () => {
    // A chunk runs to ~900 characters and regularly covers three
    // paragraphs. Clicking the third used to start the first, because
    // the only offset ever sent was the passage's own top.
    const { container, onJumpToChunk } = setup()
    const parts = spansFor(container, 1)
    expect(parts.length).toBeGreaterThan(1)

    const second = parts[1]
    const offset = Number(second.getAttribute('data-chunk-offset'))
    expect(offset).toBeGreaterThan(0)

    fireEvent.click(second)
    expect(onJumpToChunk).toHaveBeenCalledWith(1, offset, { x: 0, y: 0 })
  })

  it('marks every part of a passage that spans more than one paragraph', () => {
    // The bar says WHICH passage a click would play, so a passage broken
    // across three paragraphs is marked beside all three - that is where
    // it is. The circle control this replaced sat once, at the far right
    // of the measure, tied to nothing.
    const { container, onJumpToChunk } = setup()
    const spans = spansFor(container, 1)
    expect(spans.length).toBeGreaterThan(1)

    const bars = spans.flatMap((span) => Array.from(span.querySelectorAll('[data-chunk-bar]')))
    expect(bars).toHaveLength(spans.length)

    fireEvent.click(bars[0])
    expect(onJumpToChunk).toHaveBeenCalledTimes(1)
    expect(onJumpToChunk).toHaveBeenCalledWith(1, 0, undefined)
  })

  it('leaves no native tooltip on the passage or its bar', () => {
    // A `title` on the passage opened a browser tooltip over the NEXT
    // line of text and sat there. Whatever says what this does, it is not
    // going to be that.
    const { container } = setup()
    const span = spansFor(container, 1)[0]
    const bar = span.querySelector('[data-chunk-bar]')
    expect(bar).not.toBeNull()
    expect(span.getAttribute('title')).toBeNull()
    expect(bar!.getAttribute('title')).toBeNull()
  })

  it('ignores the click that ends a text selection', () => {
    // Otherwise finishing a drag to copy a sentence seeks the book out from
    // under the reader, which would make the text unusable for the one
    // thing people do with it besides read.
    const { container, onJumpToChunk } = setup()
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
    } as unknown as Selection)

    fireEvent.click(spansFor(container, 1)[0])
    expect(onJumpToChunk).not.toHaveBeenCalled()
    vi.mocked(window.getSelection).mockRestore()
  })

  it('offers nothing on a passage with no audio', () => {
    const { container, onJumpToChunk } = setup([0])
    const span = spansFor(container, 1)[0]
    expect(span.className).not.toContain('cursor-pointer')
    expect(span.querySelector('button')).toBeNull()

    fireEvent.click(span)
    expect(onJumpToChunk).not.toHaveBeenCalled()
  })

  it('still marks each passage under a double render (StrictMode)', () => {
    // The first piece of a chunk carries its `id` and its play control. That
    // flag was computed by MUTATING a Set while rendering, so StrictMode's
    // second pass saw every chunk already marked and no piece was ever
    // first: in the running app not one span had an id and not one control
    // was drawn, which also broke "scroll to what is being read".
    const onJumpToChunk = vi.fn()
    const { container } = render(
      <StrictMode>
        <ReaderPane
          chapters={chapters}
          chunks={chunks}
          blocksByChapter={blocks}
          onJumpToChunk={onJumpToChunk}
          playableChunkIndexes={new Set([0, 1])}
        />
      </StrictMode>,
    )

    expect(container.querySelector('#chunk-0')).not.toBeNull()
    expect(container.querySelector('#chunk-1')).not.toBeNull()
    expect(container.querySelectorAll('[data-chunk-bar]').length).toBeGreaterThan(0)
  })

  it('offers the bar and the jump on a book with no stored structure', () => {
    // Books ingested before the EPUB's blocks were kept render through
    // the orphan fallback. That used to be a second render path, and it
    // had neither the bar nor the click handler: for those books there
    // was no way to listen from a passage at all - the third feature in
    // a row the fallback was missed for. Both now go through one
    // renderer, so there is nothing left to miss.
    const onJumpToChunk = vi.fn()
    const { container } = render(
      <ReaderPane
        chapters={chapters}
        chunks={[{ id: 'k0', chapterId: 'c1', index: 0, rawText: 'First passage.' }]}
        onJumpToChunk={onJumpToChunk}
        playableChunkIndexes={new Set([0])}
      />,
    )

    // The bar is placed by measuring, so it has to be a CHILD of the
    // element carrying data-chunk-id, not a sibling of it.
    const piece = container.querySelector('[data-chunk-id="k0"]')!
    expect(piece.querySelector('[data-chunk-bar]')).not.toBeNull()

    fireEvent.click(piece)
    expect(onJumpToChunk).toHaveBeenCalledWith(0, 0, { x: 0, y: 0 })
  })

  it('leaves the text inert when no handler is given', () => {
    // Every other caller of ReaderPane - the front matter, the tests -
    // renders text that is read, not operated.
    const { container } = render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(container.querySelector('[data-chunk-index="0"]')?.className).not.toContain(
      'cursor-pointer',
    )
  })
})

describe('following the narration by lightness', () => {
  const chapters = [{ id: 'c1', index: 0, title: 'One' }]
  const chunks = [0, 1, 2, 3, 4].map((i) => ({
    id: `k${i}`, chapterId: 'c1', index: i, rawText: `Passage number ${i}.`,
  }))
  const paras = (c: HTMLElement) => Array.from(c.querySelectorAll('p'))

  it('dims a halo around the spoken passage and leaves the rest of the page alone', () => {
    // The eye responds to local contrast. Dimming the whole page buys
    // nothing extra and costs the density that makes a page look like a
    // page - and both values are legal body colours, so the halo stays
    // readable rather than becoming a teleprompter.
    const { container } = render(
      <ReaderPane chapters={chapters} chunks={chunks} activeChunkIndex={2} />,
    )
    const dim = paras(container).map((p) => p.className.includes('text-ink-dim'))
    expect(dim).toEqual([false, true, true, true, false])
  })

  it('leaves the page undimmed when nothing is being read', () => {
    const { container } = render(<ReaderPane chapters={chapters} chunks={chunks} />)
    expect(paras(container).every((p) => p.className.includes('text-ink'))).toBe(true)
    expect(paras(container).some((p) => p.className.includes('text-ink-dim'))).toBe(false)
  })
})

describe('the weight of the narrated line', () => {
  it('thickens without changing a single metric', () => {
    // font-weight would re-wrap the paragraph and shift every line below
    // it, once per sentence, for hours. A stroke thickens the letterforms
    // in place. This is the assertion that keeps someone from "improving"
    // it into a font-bold later.
    const { container } = render(
      <ReaderPane
        chapters={[{ id: 'c1', index: 0, title: 'One' }]}
        chunks={[{ id: 'k0', chapterId: 'c1', index: 0, rawText: 'One sentence here.',
          sentenceOffsets: [{ start: 0, end: 18 }] }]}
        activeChunkIndex={0}
        activeSentence={0}
      />,
    )
    const active = container.querySelector('[data-testid="sentence"][data-active="true"]')!
    expect(active.className).toContain('text-stroke')
    expect(active.className).not.toMatch(/font-(bold|semibold|medium)/)
  })
})

describe('the reader\'s own marks', () => {
  const chapters = [{ id: 'c1', index: 0, title: 'One' }]
  const chunks = [{ id: 'k0', chapterId: 'c1', index: 0, rawText: 'The quick brown fox jumps.' }]
  const mark = (over: Partial<import('../ReaderPane').ReaderMark> = {}) => ({
    id: 'm1', chunkId: 'k0', start: 4, end: 9, colour: 'green' as const,
    style: 'highlight' as const, ...over,
  })

  it('washes exactly the marked words, in the chosen colour', () => {
    const { container } = render(
      <ReaderPane chapters={chapters} chunks={chunks} marks={[mark()]} />,
    )
    const run = container.querySelector('[data-mark="m1"]')!
    expect(run.textContent).toBe('quick')
    expect(run.className).toContain('bg-mark-green')
  })

  it('underlines instead of washing when that is what was asked for', () => {
    const { container } = render(
      <ReaderPane chapters={chapters} chunks={chunks} marks={[mark({ style: 'underline' })]} />,
    )
    const run = container.querySelector('[data-mark="m1"]')!
    expect(run.className).toContain('decoration-mark-green-line')
    expect(run.className).not.toContain('bg-mark-green')
  })

  it('washes AND underlines a mark that is both at once', () => {
    // Regression: a mark had one style, so a passage could never be shown
    // as highlighted and underlined together even though the popover now
    // lets a reader ask for exactly that.
    const { container } = render(
      <ReaderPane chapters={chapters} chunks={chunks} marks={[mark({ style: 'both' })]} />,
    )
    const run = container.querySelector('[data-mark="m1"]')!
    expect(run.className).toContain('mark-wash')
    expect(run.className).toContain('mark-rule')
  })

  it('survives being read aloud at the same time', () => {
    // A mark can start mid-sentence, sit inside an italic, and be the
    // line being narrated all at once. Applied in separate passes,
    // whichever ran last would own the DOM and the others would vanish.
    const { container } = render(
      <ReaderPane
        chapters={chapters}
        chunks={[{ ...chunks[0], sentenceOffsets: [{ start: 0, end: 26 }] }]}
        marks={[mark()]}
        activeChunkIndex={0}
        activeSentence={0}
      />,
    )
    const run = container.querySelector('[data-mark="m1"]')!
    expect(run.className).toContain('bg-mark-green')
    expect(run.getAttribute('data-active')).toBe('true')
  })
})
