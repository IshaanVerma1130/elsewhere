import { themeFromStorage, type Theme } from '@/lib/theme'
import type { ReaderView } from '@/stores/readerViewStore'

/**
 * How `/try` is drawn when another page frames it: the landing's "On every
 * screen" section shows the sample on a phone and a laptop as iframes of
 * `/try?embed=1&...`, so each is the real reader in a document of its own.
 */
export type TryEmbed = {
  /** Only the reader and its player: no TopBand, no intro copy. */
  embed: boolean
  /** The view for this load, never saved. Null: the reader's own choice. */
  view: ReaderView | null
  /** The ground for this document, never saved. Null: the site's. */
  theme: Theme | null
  /** `'muted'` starts the narration silenced, as the hero does. */
  autoplay: 'muted' | false
}

const PLAIN: TryEmbed = { embed: false, view: null, theme: null, autoplay: false }

/**
 * Reads the query `/try` was opened with. Every value is checked against
 * the few it may take and anything else is dropped, so a stray or stale
 * link falls back to the reader's defaults rather than reaching the store
 * or `data-theme`. Nothing applies without `embed=1`: plain `/try` is the
 * page visitors share, and stays exactly what it was.
 */
export function parseTryEmbed(params: Record<string, string | string[] | undefined>): TryEmbed {
  const one = (k: string) => {
    const v = params[k]
    return typeof v === 'string' ? v : null
  }
  if (one('embed') !== '1') return PLAIN
  const view = one('view')
  return {
    embed: true,
    view: view === 'pages' || view === 'scroll' ? view : null,
    theme: themeFromStorage(one('theme')),
    autoplay: one('autoplay') === 'muted' ? 'muted' : false,
  }
}
