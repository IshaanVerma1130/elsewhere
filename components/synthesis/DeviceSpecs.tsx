import { Cpu, Download, Gauge, HardDrive, Laptop, MemoryStick, type LucideIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { LOCAL_BACKEND_LABEL } from '@/lib/adapters/tts/kokoro-backend'
import type { Compute } from '@/lib/adapters/tts/engines'
import type { Assessment, DeviceSpecs as Specs } from '@/lib/capability'
import { formatBytes } from '@/lib/storage/format'

/**
 * "Your device": what the browser itself says this machine is, beside what
 * narration would cost it.
 *
 * Every row is a reading, not a guess. A row the browser will not answer
 * (memory outside Chrome, free space when storage.estimate refuses) is
 * left out rather than shown as "unknown", so what is on screen is always
 * something that was measured.
 */
export function DeviceSpecs({
  specs,
  assessment,
  isKokoro,
  compute = 'cpu',
  modelCached,
  modelSizeLabel,
  blockedReason = null,
}: {
  /** Null until the first measurement lands, or off the browser path. */
  specs: Specs | null
  assessment: Assessment | null
  isKokoro: boolean
  /** Where the chosen voice is generated: the processor, or the graphics card for Supertonic. */
  compute?: Compute
  modelCached: boolean
  modelSizeLabel: string | null
  /** Why this device cannot generate in the chosen voice, shown in place of the verdict. */
  blockedReason?: string | null
}) {
  const t = useTranslations('synthesis')
  const generatesOn = !isKokoro ? t('device.cloudService') : compute === 'gpu' ? t('device.graphicsCard') : LOCAL_BACKEND_LABEL

  const rows: { label: string; value: string; icon: LucideIcon }[] = []
  if (specs?.name) rows.push({ label: t('device.device'), value: specs.name, icon: Laptop })
  rows.push({ label: t('device.generatesOn'), value: generatesOn, icon: Cpu })
  if (isKokoro && compute === 'cpu' && specs?.threads) rows.push({ label: t('device.threads'), value: String(specs.threads), icon: Gauge })
  if (isKokoro && specs?.memoryGb) rows.push({ label: t('device.memory'), value: t('device.memoryValue', { gb: specs.memoryGb }), icon: MemoryStick })
  if (isKokoro && specs?.storageHeadroom != null) {
    rows.push({ label: t('device.freeSpace'), value: formatBytes(Math.max(0, specs.storageHeadroom)), icon: HardDrive })
  }
  rows.push({
    label: t('device.voiceModel'),
    icon: Download,
    value: isKokoro
      ? modelCached
        ? modelSizeLabel
          ? t('device.downloadedSized', { size: modelSizeLabel })
          : t('device.downloaded')
        : modelSizeLabel
          ? t('device.downloadsFirstRunSized', { size: modelSizeLabel })
          : t('device.downloadsFirstRun')
      : t('device.nothingToDownload'),
  })

  return (
    <div className="mt-6">
      <h4 className="font-text text-[0.8125rem] font-semibold text-ink-faint">{t('device.yourDevice')}</h4>
      {/* One ruled list rather than a grid of boxed tiles: a tile each made
          these facts look like a dashboard to monitor rather than answers
          to glance at. */}
      <dl className="mt-2 divide-y divide-rule border-y border-rule font-text text-[0.8125rem]">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="flex shrink-0 items-center gap-2 text-ink-faint">
              <r.icon aria-hidden className="h-3.5 w-3.5 shrink-0 self-center" />
              {r.label}
            </dt>
            <dd className="text-right font-semibold text-ink tnum">{r.value}</dd>
          </div>
        ))}
      </dl>
      {blockedReason ? (
        <div className="mt-3 flex gap-3">
          <span aria-hidden className="w-px shrink-0 bg-paused" />
          <p className="min-w-0 text-xs leading-relaxed text-ink">{blockedReason}</p>
        </div>
      ) : isKokoro && assessment ? (
        <div className="mt-3 flex gap-3">
          {/* Marked by shape as well as colour: the rule is only on the
              warnings, and the headline prints the word either way. */}
          <span aria-hidden className={`w-px shrink-0 ${assessment.verdict === 'ready' ? 'bg-ready' : 'bg-paused'}`} />
          <div className="min-w-0">
            <p className="font-text text-[0.8125rem] font-semibold text-ink">{assessment.headline}</p>
            {assessment.reasons.length > 0 ? (
              <ul className="mt-1 space-y-1 text-xs leading-relaxed text-ink-soft">
                {assessment.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
