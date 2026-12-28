import { describe, it, expect } from 'vitest'
import {
  parseCreateBookBody,
  parseChaptersBody,
  ValidationError,
  isUnauthorized,
} from '@/lib/api/validation'

describe('parseCreateBookBody', () => {
  it('accepts a valid body', () => {
    expect(
      parseCreateBookBody({
        title: 'A Tale',
        author: 'Ada',
        sourceFilename: 'tale.epub',
      }),
    ).toEqual({ title: 'A Tale', author: 'Ada', sourceFilename: 'tale.epub', contentHash: null, gutenbergId: null, css: null, format: null, notice: null })
  })

  it('defaults a missing author to null', () => {
    expect(
      parseCreateBookBody({ title: 'A Tale', sourceFilename: 'tale.epub' }).author,
    ).toBeNull()
  })

  it('rejects a missing title', () => {
    expect(() => parseCreateBookBody({ sourceFilename: 'a.epub' })).toThrow(
      ValidationError,
    )
  })

  it('rejects a file that is not a book', () => {
    expect(() =>
      parseCreateBookBody({ title: 'A', sourceFilename: 'a.docx' }),
    ).toThrow(/epub/i)
  })

  it('rejects an over-long title', () => {
    expect(() =>
      parseCreateBookBody({ title: 'x'.repeat(600), sourceFilename: 'a.epub' }),
    ).toThrow(ValidationError)
  })

  it('rejects a non-object body', () => {
    expect(() => parseCreateBookBody('nope')).toThrow(ValidationError)
  })

  it('rejects null', () => {
    expect(() => parseCreateBookBody(null)).toThrow(ValidationError)
  })

  it('rejects an array body', () => {
    expect(() => parseCreateBookBody([{ title: 'A', sourceFilename: 'a.epub' }])).toThrow(
      ValidationError,
    )
  })

  it('rejects a numeric title', () => {
    expect(() =>
      parseCreateBookBody({ title: 42, sourceFilename: 'a.epub' }),
    ).toThrow(ValidationError)
  })
})

describe('parseChaptersBody', () => {
  it('accepts a valid batch', () => {
    const parsed = parseChaptersBody({
      chapters: [{ index: 0, title: 'One', text: 'Text.' }],
    })
    expect(parsed).toHaveLength(1)
    expect(parsed[0].index).toBe(0)
  })

  it('accepts a code listing as printed, and drops a language name that is not one', () => {
    // Refused, a book with one listing in it could not be uploaded at all.
    const [chapter] = parseChaptersBody({
      chapters: [
        {
          index: 0,
          title: 'One',
          text: 'x = 1',
          blocks: [
            { kind: 'code', start: 0, end: 5, marks: [{ start: 0, end: 1, kind: 'code' }], code: 'x = 1\n', lang: 'python' },
            { kind: 'code', start: 0, end: 5, marks: [], code: 'y', lang: '<script>' },
          ],
        },
      ],
    })
    expect(chapter.blocks[0]).toMatchObject({ kind: 'code', code: 'x = 1\n', lang: 'python' })
    expect(chapter.blocks[1].lang).toBeUndefined()
  })

  it('accepts a table block and keeps its shape', () => {
    // Refused, a book with a single table in it could not be uploaded.
    const table = { caption: 'C', rows: [{ cells: [{ text: 'H', header: true }, { text: 'x', colspan: 2 }] }] }
    const [chapter] = parseChaptersBody({
      chapters: [{ index: 0, title: 'One', text: 'C H x', blocks: [{ kind: 'table', start: 0, end: 5, marks: [], table }] }],
    })
    expect(chapter.blocks[0]).toMatchObject({ kind: 'table', table })
  })

  it('keeps links to the web and into the book, and refuses a script disguised as one', () => {
    // A link's href is drawn as <a href>, and the blocks come from the
    // uploader's browser: javascript: would run in every reader's session.
    const body = (links: unknown[]) => ({
      chapters: [{ index: 0, title: 'One', text: 'See here and there.', blocks: [{ kind: 'p', start: 0, end: 19, marks: [], links }] }],
    })
    const kept = [{ start: 4, end: 8, href: 'https://example.com/' }, { start: 13, end: 18, chapter: 3, at: 120 }]
    expect(parseChaptersBody(body(kept))[0].blocks[0].links).toEqual(kept)
    expect(() => parseChaptersBody(body([{ start: 4, end: 8, href: 'javascript:alert(1)' }]))).toThrow(ValidationError)
  })

  it('rejects an empty batch', () => {
    expect(() => parseChaptersBody({ chapters: [] })).toThrow(ValidationError)
  })

  it('rejects a non-array', () => {
    expect(() => parseChaptersBody({ chapters: 'no' })).toThrow(ValidationError)
  })

  it('rejects a negative index', () => {
    expect(() =>
      parseChaptersBody({ chapters: [{ index: -1, title: 'a', text: 'b' }] }),
    ).toThrow(ValidationError)
  })

  it('rejects a chapter with non-string text', () => {
    expect(() =>
      parseChaptersBody({ chapters: [{ index: 0, title: 'a', text: 42 }] }),
    ).toThrow(ValidationError)
  })

  it('rejects a non-object body', () => {
    expect(() => parseChaptersBody('nope')).toThrow(ValidationError)
  })

  it('rejects null', () => {
    expect(() => parseChaptersBody(null)).toThrow(ValidationError)
  })

  it('rejects a null entry in the chapters array', () => {
    expect(() => parseChaptersBody({ chapters: [null] })).toThrow(ValidationError)
  })

  it('rejects a non-integer index', () => {
    expect(() =>
      parseChaptersBody({ chapters: [{ index: 1.5, title: 'a', text: 'b' }] }),
    ).toThrow(ValidationError)
  })

  it('rejects a huge index', () => {
    expect(() =>
      parseChaptersBody({
        chapters: [{ index: Number.MAX_SAFE_INTEGER + 1000, title: 'a', text: 'b' }],
      }),
    ).toThrow(ValidationError)
  })

  it('rejects a numeric title', () => {
    expect(() =>
      parseChaptersBody({ chapters: [{ index: 0, title: 42, text: 'b' }] }),
    ).toThrow(ValidationError)
  })

  it('rejects an array as the body instead of an object', () => {
    expect(() => parseChaptersBody([{ index: 0, title: 'a', text: 'b' }])).toThrow(
      ValidationError,
    )
  })
})

describe('isUnauthorized', () => {
  it('is true for the UNAUTHORIZED error thrown by requireUserId', () => {
    expect(isUnauthorized(new Error('UNAUTHORIZED'))).toBe(true)
  })

  it('is false for an unrelated error', () => {
    expect(isUnauthorized(new Error('connection refused'))).toBe(false)
  })

  it('is false for a non-Error value', () => {
    expect(isUnauthorized('UNAUTHORIZED')).toBe(false)
  })

  it('is false for null', () => {
    expect(isUnauthorized(null)).toBe(false)
  })
})
