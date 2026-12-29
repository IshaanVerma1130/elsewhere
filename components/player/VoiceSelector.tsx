'use client'

import { useMemo } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { Voice } from '@/lib/adapters/tts/types'
import { renditionProviderId, voiceCompute } from '@/lib/adapters/tts/engines'
import { isSupertonicVoice } from '@/lib/adapters/tts/supertonic-voices'
import { isPiperVoice, isRetiredPiperVoice, PIPER_VOICES, type PiperVoice } from '@/lib/adapters/tts/piper-voices'
import { FIELD_LABEL } from '@/components/chrome/Field'
import { Listbox } from '@/components/chrome/Listbox'
import { VoiceAudition } from '@/components/player/VoiceAudition'
import { ComputeBadge } from '@/components/player/ComputeBadge'

export function VoiceSelector({
  voices,
  value,
  onChange,
  disabled,
  providerId,
  id = 'voice',
  compact = false,
  inlineList = false,
}: {
  voices: Voice[]
  value: string
  onChange: (voiceId: string) => void
  disabled?: boolean
  providerId: string
  id?: string
  /** On the transport: the label is for assistive tech only - see SpeedControl. */
  compact?: boolean
  /** Open the list in the flow (see Listbox `inline`), for a container that clips overflow. */
  inlineList?: boolean
}) {
  const t = useTranslations('player')
  const locale = useLocale()
  const groups = useMemo(() => {
    if (providerId === 'kokoro') {
      // By accent, then who is speaking, the way a reader chooses a narrator.
      // A Kokoro voice only appears for a book already narrated in it, in a
      // group of its own, since it plays but cannot generate (voicesForBook).
      const groups: { label: string; rank: number; voices: Voice[] }[] = []
      const add = (label: string, rank: number, v: Voice) => {
        const g = groups.find((x) => x.label === label)
        if (g) g.voices.push(v)
        else groups.push({ label, rank, voices: [v] })
      }
      for (const v of voices) {
        if (isSupertonicVoice(v.id)) {
          add(t('voice.groups.gpuVoices'), 3, v)
          continue
        }
        if (!isPiperVoice(v.id)) {
          add(t('voice.groups.premium'), 0, v)
          continue
        }
        if (isRetiredPiperVoice(v.id)) {
          add(t('voice.groups.retired'), 0, v)
          continue
        }
        // The language is in the id (`de_DE-thorsten-medium`), so a voice object that
        // carries only an id, name and description still sorts into the right group.
        if (((v as PiperVoice).family ?? v.id.split('_')[0]) !== 'en') {
          // Every other language is one group, named in the reader's own language.
          add(languageName((v as PiperVoice).lang, locale), 3, v)
          continue
        }
        const who = v.description.split(',')[0]
        const several = who.endsWith('several speakers')
        const name = several ? ((v as PiperVoice).accent ?? who) : who
        add(several ? t('voice.groups.severalSpeakers', { accent: name }) : who, name.startsWith('American') ? 1 : 2, v)
      }
      return groups.sort((a, b) => a.rank - b.rank || (a.rank === 3 ? a.label.localeCompare(b.label, locale) : 0))
    }
    return [{ label: t('voice.groups.voices'), rank: 0, voices }]
  }, [voices, providerId, t, locale])

  return (
    // items-end, not items-center: the field is a column (label above the
    // control), so centring against the whole column put the preview
    // button's centre above the control's. Both are 36px, so aligning their
    // bottoms is what lines up their centres.
    // With the list open in the flow the column grows downward, so the
    // preview button aligns to the top instead, under an invisible copy of
    // the label that holds the same height the real one takes.
    <div className={`flex gap-2 ${inlineList ? 'items-start' : 'items-end'}`}>
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className={compact ? 'sr-only' : FIELD_LABEL}>
          {t('voice.label')}
        </label>
        <Listbox
          id={id}
          value={value}
          onChange={onChange}
          disabled={disabled}
          side={compact ? 'up' : 'down'}
          align={compact ? 'end' : 'start'}
          inline={inlineList}
          listClassName={inlineList ? 'w-full' : 'w-max max-w-[min(18rem,calc(100vw-2rem))]'}
          groups={groups.map((g) => ({
            label: g.label,
            options: g.voices.map((voice) => ({
              value: voice.id,
              label: voice.name,
              badge: <ComputeBadge compute={voiceCompute(voice.id)} />,
              // Under a heading that already says "British male", each voice
              // says only what is its own - "measured", not "British male,
              // measured" four times over. The full description stays in its
              // accessible name.
              hint: withoutGroup(voice.description, g.label),
              name: `${voice.name} — ${voice.description}`,
            })),
          }))}
        >
          {/* Closed, the name leads and the description follows -
              "Heart — American female, warm". */}
          <span className="font-medium">{voices.find((v) => v.id === value)?.name ?? value}</span>
          <span className="ml-2 align-[0.0625rem]">
            <ComputeBadge compute={voiceCompute(value)} />
          </span>
          {/* On the transport the name alone: the description never fit,
              and a sentence cut off mid-word reads as a fault. */}
          {compact ? null : (
            <span className="text-ink-faint">
              {' '}
              — {voices.find((v) => v.id === value)?.description ?? ''}
            </span>
          )}
        </Listbox>
      </div>
      <div className="flex flex-col">
        {inlineList ? (
          <span aria-hidden className={`${FIELD_LABEL} invisible`}>
            {t('voice.label')}
          </span>
        ) : null}
        <VoiceAudition
          providerId={renditionProviderId(providerId, value)}
          voiceId={value}
          voiceName={voices.find((v) => v.id === value)?.name ?? value}
          labelled={!compact}
        />
      </div>
    </div>
  )
}

/**
 * A language's name in the reader's language. A language spoken in one region
 * here is just "German"; one in several ("Dutch" in the Netherlands and
 * Belgium) is told apart by region, as "Flemish" or "Brazilian Portuguese".
 */
function languageName(lang: string, locale: string): string {
  const family = lang.split('_')[0]
  const regions = new Set(PIPER_VOICES.filter((v) => v.family === family).map((v) => v.lang)).size
  const code = regions > 1 ? lang.replace('_', '-') : family
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? lang
  } catch {
    return lang
  }
}

/** "British male, measured · 63 MB" under "British male" -> "measured · 63 MB". */
function withoutGroup(description: string, group: string): string {
  const prefix = `${group.replace(' · ', ' ').toLowerCase()}, `
  return description.toLowerCase().startsWith(prefix) ? description.slice(prefix.length) : description
}
