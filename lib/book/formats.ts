/**
 * The book files the upload takes, in one place: the file picker's accept
 * list, the drop filter and the server's check on the file name all read
 * from here, so they cannot disagree about what a book is.
 */
export const BOOK_EXTENSIONS = ['epub', 'mobi', 'azw3', 'azw', 'fb2', 'fbz', 'cbz', 'cbr', 'pdf'] as const

/** The file name ends in one of BOOK_EXTENSIONS (`.fb2.zip` is FB2 too). */
export const BOOK_FILE = new RegExp(`\\.(${BOOK_EXTENSIONS.join('|')}|fb2\\.zip)$`, 'i')

const BOOK_TYPES = new Set([
  'application/epub+zip',
  'application/x-mobipocket-ebook',
  'application/vnd.amazon.ebook',
  'application/x-fictionbook+xml',
  'application/vnd.comicbook+zip',
  'application/x-cbz',
  'application/vnd.comicbook-rar',
  'application/x-cbr',
  'application/pdf',
])

/** For `<input type="file" accept>`. */
export const BOOK_ACCEPT = [...BOOK_EXTENSIONS.map((e) => `.${e}`), ...BOOK_TYPES].join(',')

export function isBookFile(file: { name: string; type: string }): boolean {
  return BOOK_FILE.test(file.name) || BOOK_TYPES.has(file.type)
}

/**
 * The largest book file the browser is asked to open. The file is parsed in
 * the reader's own tab - buffer, hash and unpacked contents together hold
 * several times its size - so this protects that tab, not the server, which
 * never sees the file. Ordinary books are a few MB; Gutenberg's proxy stops
 * at 64 MB.
 */
export const MAX_BOOK_BYTES = 100 * 1024 * 1024

/** The sentence for a file over MAX_BOOK_BYTES, or null when it is within. */
export function bookSizeProblem(file: { size: number }): string | null {
  if (file.size <= MAX_BOOK_BYTES) return null
  const mb = (n: number) => Math.ceil(n / (1024 * 1024))
  return `This file is ${mb(file.size)} MB; books up to ${mb(MAX_BOOK_BYTES)} MB can be added.`
}

/** The formats as a reader would list them. */
export const BOOK_FORMATS_PHRASE = 'EPUB, MOBI, AZW3, FB2, CBZ, CBR or PDF'

const COMIC_TYPES = new Set(['application/vnd.comicbook+zip', 'application/x-cbz', 'application/vnd.comicbook-rar', 'application/x-cbr'])

/**
 * What kind of book a file is, where it is not an ordinary ebook. 'cbz'
 * means any comic: a CBR is stored and read exactly as a CBZ is.
 */
export function bookFormat(file: { name: string; type: string }): 'pdf' | 'cbz' | null {
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return 'pdf'
  if (/\.(cbz|cbr)$/i.test(file.name) || COMIC_TYPES.has(file.type)) return 'cbz'
  return null
}
