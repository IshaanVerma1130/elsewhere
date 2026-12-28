'use client'

import { useEffect, useLayoutEffect, useState } from 'react'
import type { SampleBundle } from '@/lib/sample'
import type { TryEmbed } from '@/lib/try-embed'
import { ThemeScope } from '@/components/landing/stage/ThemeScope'
import { SampleReader } from '@/components/sample/SampleReader'
import { usePlayerStore } from '@/stores/playerStore'
import { useReaderView } from '@/stores/readerViewStore'

/** What the framing page may ask of the narration. Anything else is ignored. */
export type EmbedMessage = { type: 'try-embed'; play: boolean }

/**
 * `/try` framed by another page of this site (`/try?embed=1`): the sample
 * in the real reader and player, nothing around them. The landing's "On
 * every screen" section frames it twice, as a phone and as a laptop.
 *
 * Its own document, so its player, its narration follow and Pages' lock on
 * the document's scrolling stay inside the frame. Nothing chosen here is
 * kept: the view goes into the reader-view store for this load only (as
 * the hero does), and the ground is set on this document's `<html>` and a
 * ThemeScope (which paints it before any script), never into storage the
 * site's own pages read.
 *
 * The framing page pauses and resumes the silent narration as the frame
 * leaves and comes back into view, and from its "Pause demo" button, by
 * posting an EmbedMessage. Only a message from the window that framed it,
 * on this origin, counts.
 */
export function EmbeddedSample({ sample, embed }: { sample: SampleBundle; embed: TryEmbed }) {
  const { view, theme } = embed
  // Dropped once the framing page pauses, so a start still waiting on the
  // first passage cannot land after it.
  const [autoplay, setAutoplay] = useState(embed.autoplay)

  // Before the reader's own (passive) effect reads the choice; see HeroStage.
  useLayoutEffect(() => {
    if (!view) return
    useReaderView.setState({ bookId: null, accountDefault: view, view })
  }, [view])

  useLayoutEffect(() => {
    if (!theme) return
    const html = document.documentElement
    const before = html.dataset.theme
    html.dataset.theme = theme
    return () => {
      if (before) html.dataset.theme = before
    }
  }, [theme])

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return
      const m = e.data as Partial<EmbedMessage> | null
      if (!m || m.type !== 'try-embed' || typeof m.play !== 'boolean') return
      const s = usePlayerStore.getState()
      if (m.play) {
        if (!s.isPlaying) void s.playMuted()
      } else {
        setAutoplay(false)
        s.pause()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const reader = (
    <main className="mx-auto max-w-5xl px-5 pb-64 pt-8 sm:px-8">
      {/* The framing page draws this document as a phone and a laptop, and
          a scrollbar down the scaled frame's edge is no part of either. A
          style element, not an effect, so it holds from the first paint;
          only this embed renders it, so /try itself keeps its scrollbar. */}
      <style>{'html{scrollbar-width:none}html::-webkit-scrollbar{display:none}'}</style>
      <SampleReader sample={sample} autoplay={autoplay} />
    </main>
  )
  return theme ? (
    <ThemeScope theme={theme} className="min-h-svh">
      {reader}
    </ThemeScope>
  ) : (
    reader
  )
}
