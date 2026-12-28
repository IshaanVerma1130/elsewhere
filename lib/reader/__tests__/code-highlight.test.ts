// @vitest-environment jsdom
import hljs from 'highlight.js/lib/common'
import { describe, expect, it } from 'vitest'
import { indexChapter } from '@/lib/book/text-walk'
import { colourise, isVerse, namedLanguage } from '../code-highlight'

const JS = `const fib = (n) => {
  if (n < 2) return n
  return fib(n - 1) + fib(n - 2)
}
console.log("fib(10) = ", fib(10))
export default fib`

const page = (listing: string) =>
  `<p>Before the listing.</p><pre><code>${listing}</code></pre><p>After the listing.</p>`

describe('colouring a listing in an html chapter', () => {
  it('keeps every offset the narration and marks resolve against', () => {
    const plain = document.createElement('div')
    plain.innerHTML = page(JS.replace(/&/g, '&amp;').replace(/</g, '&lt;'))
    const before = indexChapter(plain)

    const coloured = document.createElement('div')
    coloured.innerHTML = plain.innerHTML
    const code = coloured.querySelector('code')!
    const value = colourise(hljs, code.textContent!)
    expect(value).toContain('hljs-')
    code.innerHTML = value!
    const after = indexChapter(coloured)

    expect(after.text).toBe(before.text)
    // A passage running from the paragraph before, through every token, to
    // the paragraph after - the shape of a narrated sentence or a mark.
    const to = after.text.indexOf('After') + 'After'.length
    expect(after.rangeFor(0, to)?.toString()).toBe(before.rangeFor(0, to)?.toString())
    expect(after.rangeFor(0, to)?.toString()).toContain('fib(n - 2)')
  })

  it('leaves a short unnamed listing plain rather than guess its language', () => {
    expect(colourise(hljs, 'x = 1\ny = 2', undefined)).toBeNull()
    expect(colourise(hljs, JS, undefined)).not.toBeNull()
    expect(namedLanguage('x', 'language-Julia hljs')).toBe('julia')
  })
})

// Rewards and Fairies sets "If" in <pre>: it was boxed as a listing and its
// "if", "and", "not" coloured as SQL keywords.
describe('a <pre> that holds writing', () => {
  it('is told from a program, which keeps its listing', () => {
    expect(isVerse('     If you can keep your head when all about you\n     Are losing theirs and blaming it on you;')).toBe(true)
    for (const listing of [JS, 'x = 1\ny = 2', 'cd project\nnpm install', 'def area(r):\n    return r', 'SELECT name\nFROM users\nWHERE id;']) {
      expect(isVerse(listing), listing).toBe(false)
    }
  })
})
