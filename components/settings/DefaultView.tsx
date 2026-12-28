'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import type { ReaderView } from '@/stores/readerViewStore'

/** The legacy per-browser choice, read only to preselect the first ask. */
export function legacyView(): ReaderView | null {
  try {
    const v = localStorage.getItem('reader:view')
    return v === 'pages' || v === 'scroll' ? v : null
  } catch {
    return null
  }
}

export async function saveDefaultView(view: ReaderView): Promise<boolean> {
  const res = await fetch('/api/settings/view', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ view }),
  }).catch(() => null)
  return Boolean(res?.ok)
}

const LINE = 'h-[3px] rounded-full bg-ink/25'

/** A spread (one page on a phone): columns of lines side by side, turned like a book. */
function PagesPreview() {
  return (
    <span aria-hidden className="flex h-16 w-full gap-2.5 rounded-control border border-rule bg-ground px-2.5 py-2">
      {[0, 1].map((c) => (
        <span key={c} className={`flex-1 flex-col gap-[5px] ${c === 0 ? 'flex' : 'hidden md:flex'}`}>
          {[100, 92, 96, 88, 100, 70].map((w, i) => (
            <span key={i} className={LINE} style={{ width: `${w}%` }} />
          ))}
        </span>
      ))}
    </span>
  )
}

/** One column that runs on past the bottom of the frame. */
function ScrollPreview() {
  return (
    <span
      aria-hidden
      className="flex h-16 w-full justify-center overflow-hidden rounded-control border border-rule bg-ground px-2.5 pt-2 [mask-image:linear-gradient(to_bottom,black_60%,transparent)]"
    >
      <span className="flex w-3/5 flex-col gap-[5px]">
        {[100, 94, 98, 86, 100, 92, 96, 80].map((w, i) => (
          <span key={i} className={LINE} style={{ width: `${w}%` }} />
        ))}
      </span>
    </span>
  )
}

const OPTIONS: { value: ReaderView; Preview: () => React.JSX.Element }[] = [
  { value: 'pages', Preview: PagesPreview },
  { value: 'scroll', Preview: ScrollPreview },
]

/** Pages and Scroll as two pictured choices: native radios, one checked. */
export function ViewChoice({
  value,
  onChange,
  name,
}: {
  value: ReaderView | null
  onChange: (v: ReaderView) => void
  name: string
}) {
  const t = useTranslations('settings')
  return (
    <div role="radiogroup" aria-label={t('view.label')} className="grid grid-cols-2 gap-3">
      {OPTIONS.map(({ value: v, Preview }) => (
        <label
          key={v}
          className="press flex cursor-pointer flex-col gap-2 rounded-control border border-rule p-2.5 text-left hover:border-rule-strong has-[:checked]:border-ink has-[:checked]:shadow-[0_0_0_1px_var(--ink)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--focus)]"
        >
          <input
            type="radio"
            name={name}
            value={v}
            checked={value === v}
            onChange={() => onChange(v)}
            className="sr-only"
          />
          <Preview />
          <span className="font-text text-[0.9375rem] font-semibold text-ink">{t(`view.options.${v}.label`)}</span>
          <span className="-mt-1.5 font-text text-xs leading-snug text-ink-soft">{t(`view.options.${v}.hint`)}</span>
        </label>
      ))}
    </div>
  )
}

/** Settings: the view every book opens in, saved as it is chosen. */
export function DefaultViewSetting({ initial }: { initial: ReaderView | null }) {
  const t = useTranslations('settings')
  const [view, setView] = useState<ReaderView>(initial ?? 'scroll')
  const [failed, setFailed] = useState(false)
  return (
    <div className="max-w-sm">
      <ViewChoice
        name="default-view"
        value={view}
        onChange={async (next) => {
          const prev = view
          setView(next)
          setFailed(false)
          if (!(await saveDefaultView(next))) {
            setView(prev)
            setFailed(true)
          }
        }}
      />
      {failed ? (
        <p role="alert" className="mt-2 text-xs text-ink-soft">
          {t('view.failed')}
        </p>
      ) : null}
    </div>
  )
}
