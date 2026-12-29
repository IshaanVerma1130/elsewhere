import { createParser } from './xml'

export type ManifestItem = {
  id: string
  href: string
  mediaType: string
  properties: string[]
}

/**
 * A spine entry: a manifest item plus what the SPINE says about it.
 *
 * `linear` lives on the itemref, not the item, so it cannot be folded into
 * the shared manifest object - two itemrefs may point at one item.
 */
export type SpineItem = ManifestItem & {
  /** False for `linear="no"`: present in the book, outside the reading order. */
  linear: boolean
}

export type OpfPackage = {
  title: string
  author: string | null
  manifest: Map<string, ManifestItem>
  spine: SpineItem[]
  navItem: ManifestItem | null
  ncxItem: ManifestItem | null
  /** The cover image, by either of the two ways an EPUB can name one. */
  coverItem: ManifestItem | null
  opfDir: string
}

export function toArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

export function textOf(node: unknown): string {
  if (Array.isArray(node)) return node.length > 0 ? textOf(node[0]) : ''
  if (typeof node === 'string') return node
  if (node && typeof node === 'object' && '#text' in node) {
    return String((node as Record<string, unknown>)['#text'] ?? '')
  }
  return ''
}

export function resolveHref(dir: string, href: string): string {
  const raw = href.split('#')[0]
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    decoded = raw
  }
  const segments = dir ? dir.split('/') : []
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  return segments.join('/')
}

export function findOpfPath(containerXml: string): string {
  const doc = createParser().parse(containerXml)
  const rootfiles = toArray(doc?.container?.rootfiles?.rootfile)
  const rootfile =
    rootfiles.find(
      (r) => r?.['@_media-type'] === 'application/oebps-package+xml',
    ) ?? rootfiles[0]
  const fullPath = rootfile?.['@_full-path']
  if (!fullPath) {
    throw new Error('EPUB is malformed: no rootfile found in META-INF/container.xml')
  }
  return String(fullPath)
}

export function parseOpf(opfXml: string, opfPath: string): OpfPackage {
  const doc = createParser().parse(opfXml)
  const pkg = doc?.package
  if (!pkg) throw new Error('EPUB is malformed: OPF has no package element')

  const opfDir = opfPath.includes('/')
    ? opfPath.slice(0, opfPath.lastIndexOf('/'))
    : ''

  const title = textOf(pkg.metadata?.title) || 'Untitled'
  const author =
    toArray(pkg.metadata?.creator).map(textOf).filter(Boolean).join(', ') || null

  const manifest = new Map<string, ManifestItem>()
  for (const raw of toArray(pkg.manifest?.item)) {
    const item: ManifestItem = {
      id: String(raw['@_id']),
      href: resolveHref(opfDir, String(raw['@_href'])),
      mediaType: String(raw['@_media-type'] ?? ''),
      properties: String(raw['@_properties'] ?? '').split(/\s+/).filter(Boolean),
    }
    manifest.set(item.id, item)
  }

  const spine = toArray(pkg.spine?.itemref)
    .map((ref) => {
      const item = manifest.get(String(ref['@_idref']))
      // Only the literal "no" turns it off; the attribute is optional and
      // its absence means linear, so anything unparseable stays in the
      // reading order rather than silently dropping out of the book.
      return item
        ? { ...item, linear: String(ref['@_linear'] ?? '').toLowerCase() !== 'no' }
        : undefined
    })
    .filter((i): i is SpineItem => Boolean(i))

  if (spine.length === 0) {
    throw new Error('EPUB is malformed: the spine contains no readable documents')
  }

  const navItem =
    [...manifest.values()].find((i) => i.properties.includes('nav')) ?? null

  /**
   * EPUB 3 marks the cover with a manifest property. EPUB 2 has no such
   * thing and instead points at a manifest id from a metadata <meta>, so
   * both have to be tried - and plenty of EPUB 3 files still carry the older
   * form, because that is what older readers understood.
   *
   * The media type is checked either way: some books point the cover meta at
   * the cover PAGE (an XHTML document) rather than the image on it, and
   * storing markup as a picture would put a broken image on the shelf.
   */
  const coverByProperty = [...manifest.values()].find((i) =>
    i.properties.includes('cover-image'),
  )
  const coverMetaId = toArray(pkg.metadata?.meta).find(
    (m) => String(m?.['@_name'] ?? '') === 'cover',
  )?.['@_content']
  const coverByMeta = coverMetaId ? manifest.get(String(coverMetaId)) : undefined
  const coverCandidate = coverByProperty ?? coverByMeta ?? null
  const coverItem =
    coverCandidate && coverCandidate.mediaType.startsWith('image/') ? coverCandidate : null

  const tocId = pkg.spine?.['@_toc']
  const ncxItem =
    (tocId ? manifest.get(String(tocId)) : undefined) ??
    [...manifest.values()].find(
      (i) => i.mediaType === 'application/x-dtbncx+xml',
    ) ??
    null

  return { title, author, manifest, spine, navItem, ncxItem, coverItem, opfDir }
}
