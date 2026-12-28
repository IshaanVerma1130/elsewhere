'use client'

import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useStage } from './Stage'
import { VOICES, type Voice } from './voice-samples'

/**
 * Three auditions. Playing one names that voice in the book's player, so the
 * page and the voice agree; pressing the playing one stops it. One clip at a
 * time.
 */
export function Voices() {
  const t = useTranslations('landing')
  const { voice, setVoice } = useStage()
  const [active, setActive] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => () => audio.current?.pause(), [])

  const toggle = (v: Voice) => {
    audio.current?.pause()
    if (active === v.id) {
      setActive(null)
      return
    }
    setVoice(v)
    const a = new Audio(v.src)
    audio.current = a
    a.onended = () => setActive((cur) => (cur === v.id ? null : cur))
    setActive(v.id)
    a.play().catch(() => setActive((cur) => (cur === v.id ? null : cur)))
  }

  return (
    <div className="aud" role="group" aria-label={t('v5.voices.group')}>
      {VOICES.map((v) => {
        const on = active === v.id
        return (
          <button
            key={v.id}
            type="button"
            className="aud-row press"
            data-on={on}
            data-picked={voice.id === v.id}
            aria-pressed={on}
            aria-label={t(on ? 'v5.voices.stop' : 'v5.voices.play', { name: v.name, accent: t(`v5.accents.${v.accent}`) })}
            onClick={() => toggle(v)}
          >
            <span className="aud-btn">{on ? <Pause aria-hidden /> : <Play aria-hidden />}</span>
            <span className="aud-name">{v.name}</span>
            <span className="aud-acc">{t(`v5.accents.${v.accent}`)}</span>
            <span className="aud-bars" aria-hidden="true"><s /><s /><s /><s /><s /></span>
          </button>
        )
      })}
    </div>
  )
}
