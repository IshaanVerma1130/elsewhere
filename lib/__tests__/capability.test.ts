import { describe, it, expect } from 'vitest'
import { assess } from '@/lib/capability'

const fine = { threads: 8, storageHeadroom: 5_000_000_000, memoryGb: 16 }

describe('what to tell someone before the download starts', () => {
  it('says nothing when the device is fine', () => {
    // A notice that appears every time says nothing and stops being read.
    expect(assess(fine)).toMatchObject({ verdict: 'ready', reasons: [] })
  })

  it('names each thing it actually measured', () => {
    // Not a browser sniff: a user agent would still have said yes to a
    // two-core machine that cannot keep up with playback.
    const a = assess({ threads: 2, storageHeadroom: 100 * 1024 * 1024, memoryGb: 2 })
    expect(a.verdict).toBe('slow')
    expect(a.reasons).toHaveLength(3)
    expect(a.reasons.join(' ')).toMatch(/100MB/)
    expect(a.reasons.join(' ')).toMatch(/2GB/)
  })

  it('treats a browser that will not answer as no objection', () => {
    // deviceMemory is Chrome-only and storage.estimate can refuse. An
    // unknown must not read as a problem, or every Firefox user is warned
    // about a device that is perfectly capable.
    expect(assess({ threads: null, storageHeadroom: null, memoryGb: null })).toMatchObject({
      verdict: 'ready',
    })
  })

  it('judges a Piper voice by Piper’s cost, not Kokoro’s', () => {
    // Regression: the notice judged every voice by Kokoro, so a 4GB phone
    // that picked a Piper voice - the way this app now generates on phones
    // - was told it may struggle, and told about a 305MB model it would
    // never download.
    const phone = { threads: 8, storageHeadroom: 400 * 1024 * 1024, memoryGb: 4 }
    expect(assess(phone, { engine: 'piper', sizeMb: 64 }).verdict).toBe('ready')
    expect(assess(phone).verdict).toBe('tight')
  })
})
