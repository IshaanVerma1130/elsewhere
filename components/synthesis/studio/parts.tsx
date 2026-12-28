'use client'

import { useId, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Pause } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { Voice } from '@/lib/adapters/tts/types'
import { VoiceAudition } from '@/components/player/VoiceAudition'
import { renditionProviderId, voiceCompute } from '@/lib/adapters/tts/engines'
import { ComputeBadge } from '@/components/player/ComputeBadge'

/*
 * The Audio Studio's building blocks (spec 2026-10-13-audio-studio-simplify).
 * One look throughout: rounded rows on the sunk ground, one primary button
 * per state, and a single rule between sections - never two.
 */

export const PRIMARY =
  'press inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-ink px-5 font-text text-[0.9375rem] font-semibold text-ground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
export const SECONDARY =
  'press inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border border-rule-strong px-5 font-text text-[0.9375rem] font-semibold text-ink transition-colors hover:bg-ground-sunk disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
/** Every section after the first: one rule above, none below. */
export const SECTION = 'mt-6 border-t border-rule pt-5'
const QUESTION = 'mb-2.5 font-text text-[0.875rem] font-semibold text-ink'
const ROW =
  'press flex w-full items-center gap-3 rounded-control border border-rule bg-ground px-3 py-2.5 text-left transition-[border-color,box-shadow] hover:border-rule-strong aria-checked:border-ink aria-checked:shadow-[inset_0_0_0_1px_var(--ink)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/** The book, and one line about it. */
export function StudioHeader({ title, line }: { title: string; line: string }) {
  return (
    <div>
      <p className="line-clamp-2 font-display text-[1.5rem] font-semibold leading-tight tracking-[-0.01em] text-ink [text-wrap:balance]">{title}</p>
      {line ? <p className="mt-1 font-text text-[0.875rem] text-ink-faint tnum">{line}</p> : null}
    </div>
  )
}

/** A listen-only voice cannot be made here (kokoro's, for now). */
const makeable = (v: Voice) => !v.description.includes('listen only')

/**
 * The voices as rows, each with its sample to play: the first three (plus
 * the current one when it is further down), the rest one tap away in the same style -
 * never a dropdown, which hides the very thing being chosen.
 */
export function VoiceRows({
  voices,
  value,
  onChange,
  providerId,
  disabled = false,
}: {
  voices: Voice[]
  value: string
  onChange: (id: string) => void
  providerId: string
  disabled?: boolean
}) {
  const t = useTranslations('synthesis')
  const [all, setAll] = useState(false)
  const labelId = useId()
  // The current voice stays even when it can only be listened to: it is
  // the book's own audio, and leaving it out stranded that audio.
  const usable = voices.filter((v) => makeable(v) || v.id === value)
  // The first three in the list's own order, so choosing a voice never
  // reshuffles the rows. The current voice, if it is further down, is added
  // after them rather than moved into them.
  const current = usable.find((v) => v.id === value)
  const suggested = usable.slice(0, 3)
  if (current && !suggested.includes(current)) suggested.push(current)
  const shown = all ? usable : suggested
  const rest = usable.length - suggested.length

  return (
    <div>
      <p id={labelId} className={QUESTION}>
        {t('parts.chooseVoice')}
      </p>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-col gap-1.5">
        {shown.map((v) => (
          <div key={v.id} className="flex items-center gap-2">
            <button
              type="button"
              role="radio"
              aria-checked={v.id === value}
              disabled={disabled}
              onClick={() => onChange(v.id)}
              // Shrinks beside the sample button, so a long description
              // truncates instead of pushing Preview off the sheet.
              className={`${ROW} min-w-0 flex-1`}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 font-text text-[0.9375rem] font-semibold text-ink">
                  {v.name}
                  <ComputeBadge compute={voiceCompute(v.id)} />
                </span>
                <span className="block truncate font-text text-[0.8125rem] text-ink-faint">{v.description}</span>
              </span>
            </button>
            <VoiceAudition providerId={renditionProviderId(providerId, v.id)} voiceId={v.id} voiceName={v.name} labelled />
          </div>
        ))}
      </div>
      {rest > 0 ? (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          aria-expanded={all}
          className="mt-2 font-text text-[0.875rem] text-ink-soft underline decoration-rule-strong underline-offset-4 hover:text-ink"
        >
          {all ? t('parts.fewerVoices') : t('parts.moreVoices', { count: rest })}
        </button>
      ) : null}
    </div>
  )
}

/** "Where should it live?" - asked once, before a book's first run. */
export function StorageRows({
  value,
  onChange,
  accountLine,
  accountDisabledReason,
}: {
  value: 'device' | 'cloud'
  onChange: (to: 'device' | 'cloud') => void
  accountLine: string
  accountDisabledReason: string | null
}) {
  const t = useTranslations('synthesis')
  const labelId = useId()
  return (
    <div>
      <p id={labelId} className={QUESTION}>
        {t('parts.whereLive')}
      </p>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-col gap-1.5">
        <button type="button" role="radio" aria-checked={value === 'device'} onClick={() => onChange('device')} className={ROW}>
          <span>
            <span className="block font-text text-[0.9375rem] font-semibold text-ink">{t('parts.onDevice')}</span>
            <span className="block font-text text-[0.8125rem] text-ink-faint">{t('parts.onDeviceDetail')}</span>
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value === 'cloud'}
          disabled={accountDisabledReason !== null}
          onClick={() => onChange('cloud')}
          className={ROW}
        >
          <span>
            <span className="block font-text text-[0.9375rem] font-semibold text-ink">{t('parts.inAccount')}</span>
            <span className="block font-text text-[0.8125rem] text-ink-faint">{accountDisabledReason ?? accountLine}</span>
          </span>
        </button>
      </div>
    </div>
  )
}

/** Voice and where the audio is kept, said as facts once there is audio. */
export function StudioFacts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="divide-y divide-rule font-text text-[0.875rem]">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3 py-2.5">
          <dt className="text-ink-faint">{label}</dt>
          <dd className="text-right text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * Where the audio stands, said three ways that agree: a word with its own
 * shape (never the colour alone), a big readout, and the bar. A check once
 * it is all made, a pause glyph while paused, and no mark while it is being
 * made: the word and the bar already move.
 */
export function StateWord({ state }: { state: 'making' | 'paused' | 'ready' }) {
  const t = useTranslations('synthesis')
  return (
    <p className="flex items-center gap-2 font-text text-[0.9375rem] font-semibold text-ink">
      {state === 'ready' ? (
        <span aria-hidden className="grid h-4 w-4 place-items-center rounded-full bg-ready text-ground">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      ) : state === 'paused' ? (
        <Pause aria-hidden className="h-3.5 w-3.5 fill-current text-ink-soft" />
      ) : null}
      {state === 'making' ? t('parts.making') : state === 'ready' ? t('parts.ready') : t('parts.paused')}
    </p>
  )
}

/** The readout a Progress shows: a figure and the words after it, or a word alone. */
export type Big = { figure: string; words?: string } | { plain: string }

/** "42% made": the figure in the numerals' face, the words in the text's. */
function Readout({ big }: { big: Big }) {
  if ('plain' in big) return <span className="font-display">{big.plain}</span>
  return (
    <>
      <span className="font-band tnum">{big.figure}</span>
      {big.words ? (
        <span className="font-display text-[0.6em] font-medium text-ink-soft">
          {' '}
          {big.words}
        </span>
      ) : null}
    </>
  )
}

export function Progress({
  state,
  big,
  pct,
  line,
}: {
  state: 'making' | 'paused' | 'ready'
  /** The readout; none for Ready, whose word says it. */
  big?: Big
  pct: number
  line: string
}) {
  const t = useTranslations('synthesis')
  return (
    <div>
      <StateWord state={state} />
      {big ? <p className="mt-3 text-[2.5rem] font-semibold leading-none tracking-[-0.01em] text-ink">{<Readout big={big} />}</p> : null}
      <div
        role="progressbar"
        aria-label={t('parts.audioMade')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="mt-4 h-2 w-full overflow-hidden rounded-full bg-ground-sunk"
      >
        <div
          className={`h-full origin-left rounded-full transition-transform duration-700 ease-[var(--ease-out)] ${
            state === 'making' ? 'bg-making' : state === 'ready' ? 'bg-ready' : 'bg-ink-faint'
          }`}
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      {line ? <p className="mt-2.5 font-text text-[0.875rem] leading-relaxed text-ink-soft">{line}</p> : null}
    </div>
  )
}

/** Everything that is not the state's own job, folded until asked for. */
export function MoreOptions({ children }: { children: ReactNode }) {
  const t = useTranslations('synthesis')
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    // Tighter than SECTION: the facts above already end in a row's own
    // padding, and the h-9 toggle carries its own air.
    <div className="mt-2 border-t border-rule pt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        data-tour="studio-more"
        className="flex h-9 w-full items-center justify-between font-text text-[0.9375rem] text-ink-soft hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)]"
      >
        {t('parts.moreOptions')}
        <ChevronDown
          aria-hidden
          className={`h-4 w-4 transition-[rotate] duration-300 ease-[var(--ease-out)] ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {/* Hidden, not unmounted: a download collecting the book must survive
          the section being folded away. */}
      <div id={id} hidden={!open} className="m-fade mt-3 flex flex-col gap-6">
        {children}
      </div>
    </div>
  )
}

/** A titled group inside More options. */
export function OptionGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 font-text text-[0.9375rem] font-semibold text-ink">{title}</h3>
      {children}
    </section>
  )
}
