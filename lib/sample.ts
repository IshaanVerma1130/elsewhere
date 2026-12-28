import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { ManifestEntry } from '@/lib/player/manifest'
import type { ReaderBlock, ReaderChapter, ReaderChunk } from '@/components/reader/ReaderPane'

/**
 * A book anyone can hear without an account.
 *
 * Shipped as static files rather than seeded into a library, because the
 * whole value of it is that a stranger arriving from a link hears
 * narration before being asked for anything. A seeded book needs a
 * signup first, which is precisely the friction the sample exists to
 * remove.
 *
 * The audio is pre-generated, in a free Piper voice a reader is actually
 * given. Asking someone to download a model and wait to find out whether
 * they like the product is the cliff, not the product.
 */
export type SampleBundle = {
  title: string
  author: string | null
  /** Where the text came from, and why we may ship it. */
  attribution: string
  /**
   * The voice the sample was narrated in (scripts/build-supertonic-sample.mts),
   * a Piper or a Supertonic id, so the page can name it (findCatalogueVoice).
   * The player still plays it as voice 'sample'. Optional: a bundle built
   * before it was recorded has none.
   */
  voiceId?: string
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  entries: ManifestEntry[]
  blocks: Record<string, ReaderBlock[]>
}

/**
 * Null when no sample is installed, so the route can say so plainly
 * rather than throwing. A deployment without one is a valid deployment.
 */
export async function loadSample(): Promise<SampleBundle | null> {
  try {
    const file = path.join(process.cwd(), 'public', 'sample', 'sample.json')
    return JSON.parse(await readFile(file, 'utf8')) as SampleBundle
  } catch {
    return null
  }
}
