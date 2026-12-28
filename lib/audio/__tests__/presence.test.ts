import { describe, it, expect } from 'vitest'
import { presence } from '../presence'

describe('presence', () => {
  // The browser is never trusted to report what it holds: it checks itself
  // against the server's list. A cleared or evicted store shows up here.
  it('reports passages the server expects but this browser no longer holds', () => {
    const p = presence({
      home: 'device', deviceId: 'laptop', deviceLabel: 'Chrome on macOS', thisDevice: 'laptop',
      reservation: null, moving: false, pendingUploads: 0,
      server: [{ chunkId: 'a', voiceId: 'v', storageKey: null }, { chunkId: 'b', voiceId: 'v', storageKey: null }],
      held: [{ chunkId: 'a', voiceId: 'v' }],
    })
    expect(p).toEqual({ kind: 'missing-here', missing: 1 })
  })

  // R14a: an unclaimed device-home book (deviceId null - nobody has opened
  // it yet) is never 'elsewhere' or 'stale-here'; it is judged against what
  // THIS browser holds, same as a book this device already owns. Verified
  // this fails (reports 'elsewhere') when the `|| i.deviceId === null`
  // clause is removed from presence()'s claimedElsewhere check.
  it('reports an unclaimed device-home book held here as ok, not stale-here', () => {
    const p = presence({
      home: 'device', deviceId: null, deviceLabel: null, thisDevice: 'laptop',
      reservation: null, moving: false, pendingUploads: 0,
      server: [{ chunkId: 'a', voiceId: 'v', storageKey: null }],
      held: [{ chunkId: 'a', voiceId: 'v' }],
    })
    expect(p).toEqual({ kind: 'ok' })

    // Part 4 I2, item 1: the SAME unclaimed book, but another browser has
    // just started moving it to the cloud - renditionsSummary's two
    // unlocked SELECTs (lib/storage/home.ts) can observe that reservation
    // before they observe the claim it made in the same transaction, so
    // deviceId can still read null here. Verified this fails (reports
    // 'ok') when the reservation check is not moved ahead of the
    // claimed/unclaimed branch in presence().
    const uploading = presence({
      home: 'device', deviceId: null, deviceLabel: null, thisDevice: 'laptop',
      reservation: { deviceId: 'phone' }, moving: false, pendingUploads: 0,
      server: [{ chunkId: 'a', voiceId: 'v', storageKey: null }],
      held: [{ chunkId: 'a', voiceId: 'v' }],
    })
    expect(uploading).toEqual({ kind: 'uploading', label: 'another browser', left: 1 })
  })

  // R14b: a cloud book with a live reservation held by another device (a
  // generate-to-cloud run in progress elsewhere) reads as 'uploading', not
  // plain 'cloud' - and since settleReservation clears a cloud book's own
  // deviceId/deviceLabel, there is no per-book field to name the generating
  // device by, so the label falls back to "another browser". Verified this
  // fails (reports 'cloud') when the cloud-branch reservation check is
  // removed from presence().
  it('reports a cloud book mid-generate on another device as uploading', () => {
    const p = presence({
      home: 'cloud', deviceId: null, deviceLabel: null, thisDevice: 'laptop',
      reservation: { deviceId: 'phone' }, moving: false, pendingUploads: 0,
      server: [
        { chunkId: 'a', voiceId: 'v', storageKey: 'renditions/book/a.mp3' },
        { chunkId: 'b', voiceId: 'v', storageKey: null },
      ],
      held: [],
    })
    expect(p).toEqual({ kind: 'uploading', label: 'another browser', left: 1 })
  })

  // Part 4 I1: a moveToDevice download in progress on this browser must
  // never read as 'stale-here', even though the shape looks identical
  // (held.length > 0, no reservation, home still 'cloud') - that reading
  // would offer to free the very copy being assembled. Verified this
  // fails (reports 'stale-here') when the `if (i.moving)` short-circuit is
  // removed from presence().
  it('reports a mid-download cloud book as moving, not stale-here', () => {
    const p = presence({
      home: 'cloud', deviceId: null, deviceLabel: null, thisDevice: 'laptop',
      reservation: null, moving: true, pendingUploads: 0,
      server: [{ chunkId: 'a', voiceId: 'v', storageKey: 'renditions/book/a.mp3' }],
      held: [{ chunkId: 'a', voiceId: 'v' }],
    })
    expect(p).toEqual({ kind: 'moving' })
  })

  // M11: a cloud book this browser is still uploading passages for (its own
  // outbox has entries for it) must not read as 'stale-here' either - those
  // held bytes are this browser's in-flight contribution, not a leftover.
  // Verified this fails (reports 'stale-here') when the pendingUploads
  // check is removed from presence()'s cloud branch.
  it('reports a cloud book with pending uploads as cloud, not stale-here', () => {
    const p = presence({
      home: 'cloud', deviceId: null, deviceLabel: null, thisDevice: 'laptop',
      reservation: null, moving: false, pendingUploads: 1,
      server: [{ chunkId: 'a', voiceId: 'v', storageKey: null }],
      held: [{ chunkId: 'a', voiceId: 'v' }],
    })
    expect(p).toEqual({ kind: 'cloud' })
  })
})
