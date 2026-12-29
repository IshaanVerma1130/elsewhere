'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { VoiceSelector } from '@/components/player/VoiceSelector'
import { piperVoicesInLanguage } from '@/lib/adapters/tts/piper-voices'

/**
 * The voice a new book starts in. Saved as soon as it is picked; a book
 * that already has a voice keeps it, so no audio is ever re-keyed by this.
 * English voices only: a book in another language is given that language's
 * voice when it is opened (voiceForLanguage), whatever this says.
 */
export function DefaultVoice({ initial }: { initial: string }) {
  const t = useTranslations('settings')
  const [voiceId, setVoiceId] = useState(initial)
  const [state, setState] = useState<'idle' | 'saved' | 'failed'>('idle')

  async function choose(next: string) {
    const previous = voiceId
    setVoiceId(next)
    setState('idle')
    const res = await fetch('/api/settings/voice', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voiceId: next }),
    }).catch(() => null)
    if (res?.ok) setState('saved')
    else {
      setVoiceId(previous)
      setState('failed')
    }
  }

  return (
    <div className="max-w-md">
      <VoiceSelector id="default-voice" voices={piperVoicesInLanguage('en')} value={voiceId} onChange={(v) => void choose(v)} providerId="kokoro" />
      <p role="status" className="mt-2 min-h-[1.25rem] font-text text-[0.8125rem] text-ink-faint">
        {state === 'saved' ? t('defaultVoice.saved') : state === 'failed' ? t('defaultVoice.failed') : ''}
      </p>
    </div>
  )
}
