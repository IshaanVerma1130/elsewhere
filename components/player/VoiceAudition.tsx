'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useVoiceSample } from '@/hooks/useVoiceSample'

/**
 * Hear a narrator before committing a book to one.
 *
 * One button beside the selector, not one per voice: VoiceSelector is a
 * native <select>, a button cannot live inside an <option>, and the native
 * picker is what gives a phone its wheel selector - the one part of
 * generation a phone can take part in.
 *
 * The clips are static files, so hearing a voice costs no model download.
 */
export function VoiceAudition({
  providerId,
  voiceId,
  voiceName,
  labelled = false,
}: {
  providerId: string
  voiceId: string
  voiceName: string
  /** Where the tooltip opens: below it in a sheet, above it on the transport. */
  labelled?: boolean
}) {
  const t = useTranslations('player')
  const src = `/voices/${providerId}/${voiceId}.mp3`
  // Null while the clip is being looked for: the button's space is held
  // meanwhile, so the select beside it does not jump when it appears.
  const [available, setAvailable] = useState<boolean | null>(null)
  // The hook pauses the book while a clip plays, and stops the clip when the
  // book starts: without that, an audition started while the book is playing
  // sounds like two narrators at once.
  const { activeId, toggle: toggleClip, stop } = useVoiceSample()
  const playing = activeId === src

  // HEAD, not GET: this asks whether the clip exists, it does not want the
  // bytes yet. Absent is a valid state - every Gemini voice is absent.
  //
  // Deliberately does NOT reset `available` to false here. In the
  // transport's fixed-width wrapper, dropping to false on every voice
  // change unmounted the button for each HEAD round trip and the select
  // widened and snapped back - so the previous voice's answer is kept on
  // screen until the new one arrives. A stale "true" that turns out wrong
  // cannot strand a working-looking button: pressing it plays the new
  // (missing) src, and the hook's `error` handling resets `playing`. A stale
  // "true" is also short-lived - the HEAD request below is what corrects it,
  // one round trip later.
  useEffect(() => {
    let cancelled = false
    stop()
    fetch(src, { method: 'HEAD' })
      .then((res) => !cancelled && setAvailable(res.ok))
      .catch(() => !cancelled && setAvailable(false))
    return () => {
      cancelled = true
    }
  }, [src, stop])

  if (available === null) {
    return <span aria-hidden className="block h-9 w-[5.75rem] shrink-0" />
  }
  if (!available) return null

  const toggle = () => toggleClip(src, src)

  // Constant regardless of state: the APG requires a toggle button's
  // accessible name not to change, so "Hear Heart" stays "Hear Heart" while
  // playing rather than becoming "Stop Heart". The state is carried by the
  // icon and aria-pressed instead - never by colour alone.
  // Named for what it does. The speaker glyph it replaces read as "volume"
  // and nothing on screen said otherwise.
  // The name stays put; aria-pressed carries whether it is playing.
  const label = t('audition.previewVoice', { voiceName })
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={playing}
      aria-label={label}
      data-tip={playing ? t('audition.stopSample') : t('audition.hearSample', { voiceName })}
      data-tip-side={labelled ? undefined : 'top'}
      data-tip-align="end"
      className="press relative inline-flex h-9 min-w-[5.75rem] shrink-0 items-center justify-center gap-1.5 rounded-control border border-rule px-3.5 text-ink-soft hover:border-rule-strong hover:text-ink aria-pressed:border-ink aria-pressed:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
    >
      {/* Words, not a glyph. A speaker read as volume, a play triangle
          as a second play button for the book, and headphones as "choose
          the output device". "Preview" beside the voice says exactly what
          it does. While the sample plays, three bars move beside "Stop". */}
      {playing ? (
        <span aria-hidden className="flex h-3.5 w-3.5 items-end justify-center gap-[2px]">
          <span className="eq-bar h-full w-[2px] bg-current" />
          <span className="eq-bar h-full w-[2px] bg-current [animation-delay:-240ms]" />
          <span className="eq-bar h-full w-[2px] bg-current [animation-delay:-480ms]" />
        </span>
      ) : null}
      <span className="font-text text-[0.875rem] font-medium">{playing ? t('audition.stop') : t('audition.preview')}</span>
    </button>
  )
}
