'use client'

import { useEffect, useId, useState } from 'react'
import { useTranslations } from 'next-intl'
import { storedNotesFormat, storeNotesFormat, type NotesFormat } from '@/lib/export/notes-download'

/**
 * PDF or Markdown, remembered for this browser, so the Notes sheet and the
 * Studio's Export offer the same choice and a change in one carries to the
 * other. PDF until the reader says otherwise.
 */
export function useNotesFormat(): [NotesFormat, (next: NotesFormat) => void] {
  // Read after mount: the server render has no storage, and a first paint
  // that disagreed with it would be a hydration mismatch.
  const [format, setFormat] = useState<NotesFormat>('pdf')
  useEffect(() => setFormat(storedNotesFormat()), [])
  return [
    format,
    (next) => {
      setFormat(next)
      storeNotesFormat(next)
    },
  ]
}

/** A two-way segmented radio group, the size of the buttons it sits beside. */
export function NotesFormatChoice({
  value,
  onChange,
  disabled = false,
}: {
  value: NotesFormat
  onChange: (next: NotesFormat) => void
  disabled?: boolean
}) {
  const t = useTranslations('export')
  const name = useId()
  const option = (format: NotesFormat, label: string) => (
    <label
      className={`flex h-8 cursor-pointer items-center px-2.5 font-text text-[0.875rem] transition-colors duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--focus)] ${
        value === format ? 'bg-ink text-ground' : 'text-ink-soft hover:bg-ground-sunk hover:text-ink'
      } ${disabled ? 'cursor-not-allowed opacity-45' : ''}`}
    >
      <input
        type="radio"
        name={name}
        value={format}
        checked={value === format}
        disabled={disabled}
        onChange={() => onChange(format)}
        className="sr-only"
      />
      {label}
    </label>
  )
  return (
    <fieldset className="inline-flex overflow-hidden rounded-control border border-rule">
      <legend className="sr-only">{t('notesFormat')}</legend>
      {option('pdf', 'PDF')}
      <span aria-hidden className="w-px bg-rule" />
      {option('markdown', 'Markdown')}
    </fieldset>
  )
}
