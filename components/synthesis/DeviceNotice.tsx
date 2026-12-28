'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { assess, measure, type Assessment, type DeviceFacts, type ModelCost } from '@/lib/capability'

/**
 * What this device is in for, said before the voice model's download starts.
 *
 * Runs on mount rather than on press, so the truth is on screen while
 * someone is still deciding — finding out after the download is the
 * failure this exists to prevent.
 *
 * Silent when the device is fine. A notice that appears every time says
 * nothing, and the reader stops reading it.
 */
export function DeviceNotice({
  model,
  onAssessed,
}: {
  /** The chosen voice's model: a Piper voice is judged by Piper's cost. */
  model?: ModelCost
  onAssessed?: (a: Assessment) => void
}) {
  const t = useTranslations('synthesis')
  const [facts, setFacts] = useState<DeviceFacts | null>(null)
  const assessment = facts ? assess(facts, model) : null

  useEffect(() => {
    let cancelled = false
    void measure().then((measured) => {
      if (cancelled) return
      setFacts(measured)
      onAssessed?.(assess(measured, model))
    })
    return () => {
      cancelled = true
    }
    // Once per mount. onAssessed is a callback the parent re-creates every
    // render, and depending on it would re-measure on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!assessment || assessment.verdict === 'ready') return null

  return (
    <div className="mb-4 flex gap-3">
      <span aria-hidden className="w-px shrink-0 bg-paused" />
      <div className="max-w-[62ch]">
        <p className="font-text text-[0.9375rem] font-semibold text-ink">{assessment.headline}</p>
        <ul className="mt-1.5 space-y-1 text-[15px] leading-relaxed text-ink-soft">
          {assessment.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-faint">
          {t('device.noticeTry')}
        </p>
      </div>
    </div>
  )
}
