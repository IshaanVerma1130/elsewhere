import { useTranslations } from 'next-intl'
import { noteNumber, type NoteId } from './notes'

/*
 * A superscript footnote reference that links to its entry in LandingNotes.
 * Only the first reference to a note carries the `ref-{id}` anchor the
 * back-link targets, since duplicate ids are invalid; callers that repeat a
 * note pass `first={false}`. No hooks, so it renders in server components.
 * The link keeps its natural width so the mark sits tight against the word;
 * an absolutely placed 24px square, centred on it, is the hit target
 * (WCAG 2.5.8) without widening the line.
 */
export function NoteRef({ id, first = true }: { id: NoteId; first?: boolean }) {
  const t = useTranslations('landing')
  const n = noteNumber(id)
  return (
    <sup className="text-[0.75em] leading-none">
      <a
        href={`#note-${id}`}
        id={first ? `ref-${id}` : undefined}
        aria-label={t('notes.ref', { n })}
        className="relative px-px text-center font-text font-semibold text-ink-soft underline-offset-2 hover:text-reading hover:underline after:absolute after:left-1/2 after:top-1/2 after:h-6 after:w-6 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
      >
        {n}
      </a>
    </sup>
  )
}
