import { useTranslations } from 'next-intl'

const SIZE = 40
const STROKE = 3
const RADIUS = (SIZE - STROKE) / 2

const ARC = {
  work: 'stroke-cut',
  ready: 'stroke-ready',
  failed: 'stroke-failed',
} as const

/**
 * How far an upload has got, as a ring and as words.
 *
 * `label` is the stage in words ("Sending the text"); the zone shows the
 * same words beside the ring, and the progressbar carries them with the
 * percent, so the stage is never left to the arc's colour. A failure is
 * said as its label alone: "Failed, 42%" would read as a measurement of
 * something that did not finish.
 */
export function UploadRing({
  fraction,
  tone,
  label,
}: {
  fraction: number
  tone: keyof typeof ARC
  label: string
}) {
  const t = useTranslations('library')
  const clamped = Math.min(1, Math.max(0, fraction))
  const percent = Math.round(clamped * 100)
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={tone === 'failed' ? label : t('uploadRing.valueText', { label, percent })}
      className="inline-flex shrink-0"
    >
      <svg aria-hidden viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE}>
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          className="stroke-ground-sunk"
        />
        {/* pathLength=1 so the offset is the unfilled share, whatever the
            radius. Starts at twelve o'clock, like a clock. */}
        <circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          pathLength={1}
          strokeDasharray={1}
          strokeDashoffset={1 - clamped}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          // Reduced motion: the arc jumps. The rest of the time it eases,
          // so a request finishing reads as a step forward, not a flicker.
          className={`${ARC[tone]} transition-[stroke-dashoffset] duration-300 ease-[var(--ease-out)] motion-reduce:transition-none`}
        />
      </svg>
    </span>
  )
}
