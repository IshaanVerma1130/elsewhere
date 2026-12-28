'use client'

import { useLayoutEffect } from 'react'
import type { SampleBundle } from '@/lib/sample'
import { SampleReader } from '@/components/sample/SampleReader'
import { useReaderView } from '@/stores/readerViewStore'

/**
 * The /try reader, always in Scroll view.
 *
 * This browser may have chosen Pages for its books. Pages pins a spread to
 * the window and stops the document scrolling, which is a poor frame for a
 * page that has a header and a hero above the reader: the page rendered
 * right, then flipped into the spread the moment the store was read. The
 * landing page's stage does the same (HeroStage). A layout effect, so it
 * lands before the reader's own effect reads the choice; put back on the
 * way out.
 */
export function TryReader({ sample }: { sample: SampleBundle }) {
  useLayoutEffect(() => {
    const { bookId, accountDefault } = useReaderView.getState()
    useReaderView.setState({ bookId: null, accountDefault: 'scroll', view: 'scroll' })
    return () => useReaderView.setState({ bookId, accountDefault })
  }, [])
  return <SampleReader sample={sample} hideRail />
}
