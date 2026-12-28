import type { CloudUsage } from './quota'

export type BandSegment = { kind: 'stored' | 'reserved' | 'preview' | 'overflow'; from: number; to: number }

const round = (n: number) => Math.round(n * 1000) / 1000

export function bandSegments(u: CloudUsage, previewBytes = 0) {
  const q = u.quotaBytes
  const stored = u.storedBytes / q
  const reserved = u.reservedBytes / q
  const segments: BandSegment[] = [
    { kind: 'stored', from: 0, to: round(stored) },
    { kind: 'reserved', from: round(stored), to: round(stored + reserved) },
  ]
  const shortBy = Math.max(0, previewBytes - u.freeBytes)
  if (previewBytes > 0) {
    const start = stored + reserved
    const end = start + previewBytes / q
    segments.push({ kind: 'preview', from: round(start), to: round(Math.min(end, 1)) })
    if (end > 1) segments.push({ kind: 'overflow', from: 1, to: round(end) })
  }
  return { segments, fits: shortBy === 0, shortBy }
}
