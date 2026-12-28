'use client'

import { useId, useMemo, useState } from 'react'
import { CornerDownRight, Play } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { MarkRow } from '@/lib/reader/marks-index'
import type { ReaderMark } from '@/components/reader/ReaderPane'

const SWATCH: Record<ReaderMark['colour'], string> = {
  yellow: 'bg-mark-yellow', green: 'bg-mark-green', blue: 'bg-mark-blue', pink: 'bg-mark-pink', purple: 'bg-mark-purple',
}
/** The page's underline colour, handed to .mark-rule as it is in the text. */
const RULE: Record<ReaderMark['colour'], string> = {
  yellow: '[--mark-line:var(--mark-yellow-line)]',
  green: '[--mark-line:var(--mark-green-line)]',
  blue: '[--mark-line:var(--mark-blue-line)]',
  pink: '[--mark-line:var(--mark-pink-line)]',
  purple: '[--mark-line:var(--mark-purple-line)]',
}

type Kind = 'highlight' | 'underline'
/** A mark that is both is in both lists: it is highlighted, and it is underlined. */
const isKind = (style: ReaderMark['style'], kind: Kind) => style === kind || style === 'both'

/**
 * Every mark in the book, grouped under its chapter, in reading order.
 *
 * The colour is a swatch AND its name, because colour is never the only
 * carrier. Jump works with no audio at all; Listen says plainly when this
 * device has none for the passage - in a visible line, not only to a
 * screen reader, because a phone with no audio is the usual case.
 */
export function MarksIndex({
  rows,
  playable,
  onJump,
  onListen,
}: {
  rows: MarkRow[]
  playable: Set<number>
  onJump: (row: MarkRow) => void
  onListen: (row: MarkRow) => void
}) {
  const t = useTranslations('reader')
  const [colour, setColour] = useState<ReaderMark['colour'] | null>(null)
  const [kind, setKind] = useState<Kind | null>(null)
  const noAudioId = useId()

  const counts = useMemo(() => {
    const c = new Map<ReaderMark['colour'], number>()
    for (const r of rows) c.set(r.colour, (c.get(r.colour) ?? 0) + 1)
    return c
  }, [rows])
  const kinds = useMemo(() => {
    const c = new Map<Kind, number>()
    for (const k of ['highlight', 'underline'] as const) {
      const n = rows.filter((r) => isKind(r.style, k)).length
      if (n > 0) c.set(k, n)
    }
    return c
  }, [rows])

  // The index stays mounted inside the closed sheet, so the filter outlives
  // the marks it was chosen for. Deleting the last pink mark must not leave
  // a filter with no chip hiding every row.
  const active = colour && counts.has(colour) ? colour : null
  const activeKind = kind && kinds.has(kind) ? kind : null
  const shown = rows.filter(
    (r) => (!active || r.colour === active) && (!activeKind || isKind(r.style, activeKind)),
  )
  const someSilent = rows.some((r) => !playable.has(r.chunkIndex))

  // DESIGN.md's filter pill: 2px radius, Ink fill with Paper text when
  // pressed - the same as the logs filters.
  const chip = 'press h-8 rounded-control px-3 font-text text-xs text-ink-soft hover:bg-ground-sunk hover:text-ink aria-pressed:bg-ink aria-pressed:font-semibold aria-pressed:text-ground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

  let lastChapter: string | null = null
  return (
    <div>
      {someSilent ? (
        <p id={noAudioId} className="mb-4 font-text text-[13px] leading-snug text-ink-soft">
          {t('marksIndex.noAudio')}
        </p>
      ) : null}

      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t('marksIndex.filter')}>
        <button
          type="button"
          aria-pressed={active === null && activeKind === null}
          onClick={() => {
            setColour(null)
            setKind(null)
          }}
          className={chip}
        >
          {t('marksIndex.all', { count: rows.length })}
        </button>
        {/* Only when there is something to tell apart: a book marked only
            one way would get a chip that filters nothing out. */}
        {kinds.size > 1
          ? [...kinds].map(([k, n]) => (
              <button
                key={k}
                type="button"
                aria-pressed={activeKind === k}
                onClick={() => setKind(activeKind === k ? null : k)}
                className={`${chip} inline-flex items-center gap-1.5`}
              >
                {t(`marksIndex.kindChip.${k}`, { count: n })}
              </button>
            ))
          : null}
        {[...counts].map(([c, n]) => (
          <button key={c} type="button" aria-pressed={active === c} onClick={() => setColour(c)} className={`${chip} inline-flex items-center gap-1.5`}>
            <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${SWATCH[c]}`} />
            {t(`marksIndex.colourChip.${c}`, { count: n })}
          </button>
        ))}
      </div>

      {/* Keyed on the filter, so changing it lays the list out again one
          note after another rather than swapping it wholesale. */}
      <ol key={`${active ?? 'all'}-${activeKind ?? 'all'}`} className="m-stagger space-y-6">
        {shown.map((r, i) => {
          const heading = r.chapterTitle !== lastChapter ? r.chapterTitle : null
          lastChapter = r.chapterTitle
          const canListen = playable.has(r.chunkIndex)
          return (
            <li key={r.id} style={{ '--i': i } as React.CSSProperties}>
              {heading ? (
                <h3 className="mb-2 font-text text-[13px] font-semibold text-ink-soft">{heading}</h3>
              ) : null}
              {/* Drawn the way the page draws it: a wash for a highlight, the
                  coloured rule under every line for an underline, both for
                  both. Every row used to be a wash, whatever the mark was. */}
              <p
                className={`rounded-control px-2.5 py-1.5 text-[17px] leading-relaxed text-ink ${
                  isKind(r.style, 'highlight') ? SWATCH[r.colour] : ''
                }`}
              >
                {isKind(r.style, 'underline') ? (
                  <span className={`mark-rule ${RULE[r.colour]} [box-decoration-break:clone] [-webkit-box-decoration-break:clone]`}>
                    {r.text}
                  </span>
                ) : (
                  r.text
                )}
              </p>
              {r.note ? (
                <p className="mt-2 border-l-2 border-rule-strong pl-3 text-[15px] leading-relaxed text-ink-soft">
                  {r.note}
                </p>
              ) : null}
              <div className="mt-2.5 flex gap-2 font-text text-[13px]">
                <button type="button" onClick={() => onJump(r)} className="press inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-reading hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]">
                  <CornerDownRight aria-hidden className="h-3.5 w-3.5" />
                  {t('marksIndex.jump')}
                </button>
                {/* aria-disabled, not disabled: a disabled button leaves the
                    tab order, and the reason with it. */}
                <button
                  type="button"
                  onClick={() => {
                    if (canListen) onListen(r)
                  }}
                  aria-disabled={canListen ? undefined : true}
                  aria-describedby={canListen ? undefined : noAudioId}
                  className="press inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-reading hover:bg-ground-sunk aria-disabled:cursor-not-allowed aria-disabled:text-ink-faint aria-disabled:hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
                >
                  <Play aria-hidden className="h-3.5 w-3.5" />
                  {t('listenFromHere')}
                </button>
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
