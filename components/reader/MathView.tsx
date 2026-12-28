'use client'

import { useLayoutEffect, useRef } from 'react'
import { MATH_ATTRIBUTES, MATH_ELEMENTS, MATHML_NS } from '@/lib/reader/mathml'

/**
 * Rebuilds a formula from its stored MathML, keeping only the elements and
 * attributes MathML Core draws (the same list the extractor used), and never
 * through innerHTML: what is stored came from the reader's browser and is
 * treated as untrusted.
 */
function build(mathml: string): Element | null {
  const doc = new DOMParser().parseFromString(mathml.replace(/^<math\b/, `<math xmlns="${MATHML_NS}"`), 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) return null
  const copy = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent ?? '')
    if (node.nodeType !== Node.ELEMENT_NODE) return null
    const el = node as Element
    if (!MATH_ELEMENTS.has(el.localName)) return null
    const out = document.createElementNS(MATHML_NS, el.localName)
    for (const attr of Array.from(el.attributes)) {
      if (MATH_ATTRIBUTES.has(attr.name)) out.setAttribute(attr.name, attr.value)
    }
    for (const child of Array.from(el.childNodes)) {
      const c = copy(child)
      if (c) out.appendChild(c)
    }
    return out
  }
  const root = copy(doc.documentElement)
  return root instanceof Element ? root : null
}

/** Smallest a formula is shrunk to fit its column; past that it scrolls. */
const MIN_SCALE = 0.6

/**
 * Fits formulas wider than their column: shrunk first, since a formula seen
 * whole is worth more than one at full size, then scrolled sideways. One
 * observer for every formula in the book - a linear algebra text has ten
 * thousand - and it reads every size before it writes any, so a resize is
 * one layout, not one per formula.
 */
let observer: ResizeObserver | null = null

/**
 * A formula cut at the column's edge shows a shadow there while more of it
 * lies to the right: on a phone the scrollbar is hidden until touched, and
 * a hard cut reads as the end of the formula. A shadow, not a fade - fading
 * dimmed the very symbols left in view.
 */
function markMore(el: HTMLElement) {
  const more = el.style.overflowX === 'auto' && el.scrollLeft + el.clientWidth < el.scrollWidth - 1
  if (more !== 'more' in el.dataset) el.toggleAttribute('data-more', more)
}

function fitter(): ResizeObserver {
  observer ??= new ResizeObserver((entries) => {
    const plans = entries.map(({ target }) => {
      const el = target as HTMLElement
      const scale = Number(el.dataset.scale ?? 1)
      const natural = el.scrollWidth / scale
      const room = el.parentElement?.closest('p, li, blockquote, dd, td, figure, div')?.clientWidth ?? natural
      return { el, scale: natural > room ? Math.max(MIN_SCALE, room / natural) : 1, overflows: natural * MIN_SCALE > room }
    })
    for (const { el, scale, overflows } of plans) {
      if (Number(el.dataset.scale ?? 1) !== scale) {
        el.dataset.scale = String(scale)
        el.style.fontSize = scale === 1 ? '' : `${scale}em`
      }
      el.style.overflowX = overflows ? 'auto' : ''
      el.style.overflowY = overflows ? 'hidden' : ''
      if (overflows && !el.dataset.scrolls) {
        el.dataset.scrolls = ''
        el.addEventListener('scroll', () => markMore(el), { passive: true })
      }
      markMore(el)
    }
  })
  return observer
}

/**
 * A formula from the book, drawn by the browser's own MathML. It lives in a
 * shadow root: the reader's selection, marks and narrated-sentence
 * highlighting all measure the page's text, and the formula's own symbols
 * must not be counted among it (its words sit beside it, visually hidden).
 */
export function MathView({ mathml }: { mathml: string }) {
  const host = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    const formula = build(mathml)
    shadow.replaceChildren(...(formula ? [formula] : []))
    const fit = typeof ResizeObserver === 'undefined' ? null : fitter()
    fit?.observe(el)
    return () => fit?.unobserve(el)
  }, [mathml])
  // A block formula takes its own line; an inline one sits in the sentence.
  const display = /^<math[^>]*\sdisplay="block"/.test(mathml)
  return (
    <span
      ref={host}
      aria-hidden
      data-math=""
      className={`max-w-full [scrollbar-color:var(--rule-strong)_transparent] [scrollbar-width:thin] data-[more]:shadow-[inset_-14px_0_12px_-12px_rgba(0,0,0,0.18)] ${display ? 'my-3 block text-center' : 'inline-block align-middle'}`}
    />
  )
}
