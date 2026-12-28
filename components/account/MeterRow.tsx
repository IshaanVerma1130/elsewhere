import type { Meter } from '@/lib/account/meters'

/**
 * One allowance: its name, what is spent, and a bar showing how full it is.
 * A null value is "No limit", and an unlimited allowance has no bar - there
 * is nothing for it to be full of - but keeps the bar's room. The numbers
 * are Archivo; the words are not.
 */
export function MeterRow({ meter }: { meter: Meter }) {
  const { label, value, spoken, fraction } = meter
  return (
    <div>
      <div className="flex h-5 items-baseline justify-between gap-3 font-text text-[0.8125rem] leading-5 text-ink-soft">
        <dt>{label}</dt>
        {/* The figure is in the visible text; the label says it in words
            ("6 hours 40 minutes of 20 hours") rather than "6 h 40 m slash". */}
        <dd aria-label={spoken || undefined}>
          {value === null ? spoken : <span className="font-band tnum text-ink">{value}</span>}
        </dd>
      </div>
      <div aria-hidden className={`mt-1.5 h-1 ${fraction === null ? '' : 'bg-ground-sunk'}`}>
        {fraction === null ? null : <div className="h-full bg-ink" style={{ width: `${Math.round(fraction * 100)}%` }} />}
      </div>
    </div>
  )
}
