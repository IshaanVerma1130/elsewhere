import { useTranslations } from 'next-intl'
import { NoteRef } from '@/components/landing/notes/NoteRef'

/*
 * What it reads and what it does, as a strip of plain words under the
 * pitch. PDF and comics repeat the sub-line's notes, so they do not take
 * the anchor again; the voices are first referenced here.
 */
const ITEMS = ['epub', 'mobi', 'azw3', 'fb2', 'pdf', 'comics', 'marks', 'sync', 'mp3', 'voices'] as const

/** The formats and features, as an even grid (hero.css). A server component. */
export function SpecStrip({ className }: { className?: string }) {
  const t = useTranslations('landing')
  return (
    <ul aria-label={t('spec.label')} className={`hero-spec font-text text-sm text-ink ${className ?? ''}`}>
      {ITEMS.map((key) => (
        <li key={key}>
          <span>
            {t.rich(`spec.${key}`, {
              comics: () => <NoteRef id="comics" first={false} />,
              voices: () => <NoteRef id="voices" />,
            })}
          </span>
        </li>
      ))}
    </ul>
  )
}
