import { parse as parseHtml, type HTMLElement } from 'node-html-parser'
import { createParser } from './xml'
import { resolveHref, toArray, textOf } from './opf'

export type NavEntry = {
  title: string
  href: string
  fragment: string | null
  /**
   * Nesting level, 0 for a top-level entry.
   *
   * A contents list is a tree in the book and was being read as a flat list,
   * so "PART 1" and the chapters under it arrived indistinguishable. Keeping
   * the depth is what lets the sidebar show the structure the book actually
   * has.
   */
  depth: number
}

/** Deeper than this is not navigation any more, and indenting it stops helping. */
const MAX_DEPTH = 5

function splitTarget(dir: string, raw: string): { href: string; fragment: string | null } {
  const hash = raw.indexOf('#')
  let fragment: string | null = null
  if (hash >= 0) {
    const rawFragment = raw.slice(hash + 1)
    try {
      fragment = decodeURIComponent(rawFragment)
    } catch {
      fragment = rawFragment
    }
  }
  return { href: resolveHref(dir, raw), fragment }
}

export function parseNavDocument(xhtml: string, navDir: string): NavEntry[] {
  const root = parseHtml(xhtml)
  const navs = root.querySelectorAll('nav')
  const toc =
    navs.find((n) => (n.getAttribute('epub:type') ?? '').split(/\s+/).includes('toc')) ??
    null
  if (!toc) return []

  const entries: NavEntry[] = []

  // A real walk, not querySelectorAll('a'): the anchors are the same either
  // way, but a flat query throws away the <ol> nesting that IS the structure.
  // Only the immediate <li> children of a list count as that list's items, so
  // an anchor inside a nested list is not also counted at its parent's depth.
  const walkList = (list: HTMLElement, depth: number): void => {
    if (depth > MAX_DEPTH) return
    for (const item of list.childNodes) {
      const li = item as HTMLElement
      if ((li.rawTagName?.toLowerCase() ?? '') !== 'li') continue

      // The FIRST anchor that is not inside a nested list - that is this
      // item's own label, and anything deeper belongs to the sublist.
      const anchor = li
        .querySelectorAll('a')
        .find((a) => a.closest('ol') === list || a.closest('ul') === list)
      if (anchor) {
        const raw = anchor.getAttribute('href')
        const title = anchor.text.replace(/\s+/g, ' ').trim()
        if (raw && title) entries.push({ title, ...splitTarget(navDir, raw), depth })
      }

      for (const child of li.childNodes) {
        const tag = (child as HTMLElement).rawTagName?.toLowerCase() ?? ''
        if (tag === 'ol' || tag === 'ul') walkList(child as HTMLElement, depth + 1)
      }
    }
  }

  const rootList = toc.querySelector('ol') ?? toc.querySelector('ul')
  if (rootList) {
    walkList(rootList, 0)
  } else {
    // A contents list with no list markup at all. Flat is then the truth
    // rather than a loss, so this keeps the old behaviour for it.
    for (const anchor of toc.querySelectorAll('a')) {
      const raw = anchor.getAttribute('href')
      const title = anchor.text.replace(/\s+/g, ' ').trim()
      if (!raw || !title) continue
      entries.push({ title, ...splitTarget(navDir, raw), depth: 0 })
    }
  }
  return entries
}

type NcxLabel = { text?: unknown }

type NcxPoint = {
  '@_playOrder'?: string
  navLabel?: NcxLabel | NcxLabel[]
  content?: { '@_src'?: string }
  navPoint?: unknown
}

export function parseNcx(ncxXml: string, ncxDir: string): NavEntry[] {
  const doc = createParser().parse(ncxXml)
  const collected: { playOrder: number | undefined; docIndex: number; entry: NavEntry }[] = []
  let docIndex = 0

  const walk = (points: NcxPoint[], depth: number): void => {
    if (depth > MAX_DEPTH) return
    for (const point of points) {
      const src = point.content?.['@_src']
      const label = toArray(point.navLabel)[0]
      const title = textOf(label?.text).replace(/\s+/g, ' ').trim()
      if (src && title) {
        const rawOrder = point['@_playOrder']
        const playOrder = rawOrder !== undefined ? Number(rawOrder) : undefined
        collected.push({
          playOrder,
          docIndex: docIndex++,
          entry: { title, ...splitTarget(ncxDir, src), depth },
        })
      }
      // Nested navPoints were already walked; only their depth was lost.
      walk(toArray(point.navPoint) as NcxPoint[], depth + 1)
    }
  }

  walk(toArray(doc?.ncx?.navMap?.navPoint) as NcxPoint[], 0)

  const allHaveValidOrder = collected.every(
    (c) => c.playOrder !== undefined && Number.isFinite(c.playOrder),
  )
  if (allHaveValidOrder) {
    collected.sort((a, b) => a.playOrder! - b.playOrder! || a.docIndex - b.docIndex)
  }
  return collected.map((c) => c.entry)
}
