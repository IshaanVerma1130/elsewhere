import { BRAND } from '@/lib/brand'
import en from '@/messages/en/landing.json'
import { LANGUAGE_COUNT, VOICE_COUNT as ALL_VOICES } from '@/lib/adapters/tts/catalogue'

/*
 * "How it compares." Every competitor claim here was read on the vendor's
 * own pages on 2026-10-21: its pricing page, help centre or docs, App Store
 * listing, or newsroom (.superpowers/sdd/2026-10-21-landing/competitors.md
 * is the record). A claim stands only where one of those pages says it; a
 * cell nothing confirmed is `null` and renders as "—", never as a guess in
 * either direction. Each claim names its sources, and every source is
 * listed in the section's disclosure.
 *
 * Our own column comes only from the spec's verified facts (lib/limits.ts,
 * lib/book/formats.ts, the voice list), and states our limits as plainly as
 * theirs: the price carries note 1 and the caps have rows of their own.
 * Narration is *made* on the device, but the text and audio are kept with
 * the account, so nothing here says "never leaves your device".
 *
 * The words live in messages/en/landing.json under `compare`; the table
 * renders them in the reader's language. This module keeps the structure
 * (marks, footnotes, sources) and builds the English text /llms-full.txt
 * reads, which stays English.
 */

export const AS_OF = en.compare.asOf

const URLS = {
  'eleven-pricing': 'https://elevenreader.io/pricing',
  'eleven-app': 'https://apps.apple.com/us/app/elevenreader-text-to-audio/id6479373050',
  'eleven-docs': 'https://elevenlabs.io/docs/help-center/product/distribution-publishing/eleven-reader-publishing/what-is-eleven-labs-and-the-eleven-reader-app',
  'speechify-pricing': 'https://speechify.com/pricing/',
  'speechify-app': 'https://apps.apple.com/us/app/speechify-text-to-speech-audio/id1209815023',
  'speechify-epub': 'https://speechify.com/blog/text-to-speech-epub/',
  'speechify-ondevice': 'https://speechify.com/news/speechify-launches-on-device-ios-ai-voices-for-offline-reading/',
  'kindle-app': 'https://apps.apple.com/us/app/amazon-kindle/id302584613',
  'kindle-ku': 'https://www.aboutamazon.com/news/devices/what-is-kindle-unlimited',
  'kindle-send': 'https://www.amazon.com/gp/help/customer/display.html?nodeId=G5WYD9SAF7PGXRNA',
  'kindle-assistive': 'https://www.amazon.com/gp/help/customer/display.html?nodeId=TqLHvK6eo6O7DJVQoZ',
  'audible-immersion': 'https://help.audible.com/s/article/learn-about-immersion-reading?language=en_US',
  'apple-books-app': 'https://apps.apple.com/us/app/apple-books/id364709193',
  'apple-import': 'https://support.apple.com/guide/books/import-books-audiobooks-or-pdfs-ibkseed72068/mac',
  'apple-sync': 'https://support.apple.com/guide/iphone/access-books-on-other-apple-devices-iphb886e1752/ios',
  'apple-narration': 'https://authors.apple.com/support/4519-digital-narration-audiobooks',
  'readest-site': 'https://readest.com/',
  'readest-pricing': 'https://readest.com/pricing',
  'readest-listen': 'https://readest.com/docs/listen',
  'readest-app': 'https://apps.apple.com/us/app/readest-ebook-reader/id6738622779',
  'readest-github': 'https://github.com/readest/readest',
} as const

export type SourceId = keyof typeof URLS

export const SOURCES = (Object.keys(URLS) as SourceId[]).map((id) => ({
  id,
  label: en.compare.sources[id],
  url: URLS[id],
}))

export const PRODUCTS = [
  { id: 'audiobook', name: BRAND.name },
  { id: 'elevenreader', name: 'ElevenReader' },
  { id: 'speechify', name: 'Speechify' },
  { id: 'kindle', name: 'Kindle' },
  { id: 'applebooks', name: 'Apple Books' },
  { id: 'readest', name: 'Readest' },
] as const

export type ProductId = (typeof PRODUCTS)[number]['id']
type Theirs = Exclude<ProductId, 'audiobook'>

/** yes / partly / no, on the rows that ask a yes-or-no question. */
export type Mark = 'yes' | 'partial' | 'no'

export const MARK_TEXT: Record<Mark, string> = en.compare.marks

/**
 * `mark` only on rows whose heading is a yes-or-no question; a price or a
 * list of formats is its note alone. `brief` is the phone's line, where one
 * competitor column shares the width with ours: the same claim in fewer
 * words, never something else.
 */
export type Claim = { mark?: Mark; note: string; brief?: string }
/** A competitor's claim carries where it was read. */
export type SourcedClaim = Claim & { sources: readonly SourceId[] }

export type Row = {
  id: RowId
  /** The row header. */
  heading: string
  cells: { audiobook: Claim } & Record<Theirs, SourcedClaim | null>
}

type Shape = { mark?: Mark; sources?: readonly SourceId[] }

/** The voice and language counts the Voices row names, the only figures filled into a sentence. */
export const VOICE_COUNT = ALL_VOICES
export { LANGUAGE_COUNT }

const SHAPE = {
  price: {
    audiobook: {},
    elevenreader: { sources: ['eleven-pricing', 'eleven-app'] },
    speechify: { sources: ['speechify-pricing'] },
    kindle: { sources: ['kindle-app', 'kindle-ku'] },
    applebooks: { sources: ['apple-books-app'] },
    readest: { sources: ['readest-pricing'] },
  },
  books: {
    audiobook: {},
    elevenreader: null,
    speechify: null,
    kindle: null,
    applebooks: null,
    readest: { sources: ['readest-pricing'] },
  },
  listening: {
    audiobook: {},
    elevenreader: { sources: ['eleven-pricing'] },
    speechify: { sources: ['speechify-pricing'] },
    kindle: null,
    applebooks: null,
    readest: { sources: ['readest-pricing'] },
  },
  'own-audio': {
    audiobook: { mark: 'yes' },
    elevenreader: { mark: 'yes', sources: ['eleven-docs'] },
    speechify: { mark: 'yes', sources: ['speechify-epub', 'speechify-app'] },
    kindle: { sources: ['kindle-assistive'] },
    applebooks: null,
    readest: { mark: 'yes', sources: ['readest-listen'] },
  },
  voices: {
    audiobook: {},
    elevenreader: { sources: ['eleven-docs'] },
    speechify: { sources: ['speechify-pricing'] },
    kindle: { sources: ['kindle-assistive', 'kindle-app'] },
    applebooks: { sources: ['apple-books-app', 'apple-narration'] },
    readest: { sources: ['readest-listen', 'readest-pricing'] },
  },
  formats: {
    audiobook: {},
    elevenreader: { sources: ['eleven-docs', 'eleven-app'] },
    speechify: { sources: ['speechify-epub', 'speechify-app'] },
    kindle: { sources: ['kindle-send'] },
    applebooks: { sources: ['apple-import'] },
    readest: { sources: ['readest-app', 'readest-github'] },
  },
  'read-along': {
    audiobook: { mark: 'yes' },
    elevenreader: { mark: 'yes', sources: ['eleven-app'] },
    speechify: { mark: 'yes', sources: ['speechify-app'] },
    kindle: { mark: 'partial', sources: ['kindle-assistive', 'audible-immersion'] },
    applebooks: null,
    readest: { mark: 'yes', sources: ['readest-listen'] },
  },
  offline: {
    audiobook: { mark: 'yes' },
    elevenreader: { mark: 'partial', sources: ['eleven-pricing'] },
    speechify: { mark: 'partial', sources: ['speechify-ondevice'] },
    kindle: null,
    applebooks: null,
    readest: { mark: 'partial', sources: ['readest-listen', 'readest-pricing'] },
  },
  marks: {
    audiobook: { mark: 'yes' },
    elevenreader: null,
    speechify: null,
    kindle: null,
    applebooks: { mark: 'yes', sources: ['apple-books-app', 'apple-sync'] },
    readest: null,
  },
  'spoken-maths': {
    audiobook: { mark: 'yes' },
    elevenreader: null,
    speechify: null,
    kindle: null,
    applebooks: null,
    readest: null,
  },
  'free-books': {
    audiobook: { mark: 'yes' },
    elevenreader: null,
    speechify: null,
    kindle: null,
    applebooks: null,
    readest: null,
  },
  runs: {
    audiobook: {},
    elevenreader: { sources: ['eleven-docs'] },
    speechify: { sources: ['speechify-pricing'] },
    kindle: { sources: ['kindle-ku'] },
    applebooks: { sources: ['apple-books-app', 'apple-sync'] },
    readest: { sources: ['readest-site'] },
  },
} as const satisfies Record<string, { audiobook: Shape } & Record<Theirs, (Shape & { sources: readonly SourceId[] }) | null>>

export type RowId = keyof typeof SHAPE

type Words = { heading: string; cells: Record<string, { note: string; brief?: string } | undefined> }
const WORDS = en.compare.rows as Record<RowId, Words>

export const ROW_IDS = Object.keys(SHAPE) as RowId[]

/** The structural half of a cell (mark, footnote, sources), for the table to pair with its words. */
export const shapeOf = (id: RowId, product: ProductId): (Shape & { sources?: readonly SourceId[] }) | null =>
  SHAPE[id][product as 'audiobook']

export const ROWS: Row[] = ROW_IDS.map((id) => {
  const cell = (product: ProductId) => {
    const shape = shapeOf(id, product)
    const words = WORDS[id].cells[product]
    if (!shape || !words) return null
    const fill = (s: string) => s.replace('{count}', String(VOICE_COUNT)).replace('{languages}', String(LANGUAGE_COUNT))
    return { ...shape, note: fill(words.note), ...(words.brief ? { brief: fill(words.brief) } : {}) }
  }
  return { id, heading: WORDS[id].heading, cells: Object.fromEntries(PRODUCTS.map((p) => [p.id, cell(p.id)])) } as Row
})
