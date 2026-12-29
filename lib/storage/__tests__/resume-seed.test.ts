import { describe, it, expect } from 'vitest'
import { planResumeSeed } from '../resume-seed'

describe('planResumeSeed', () => {
  // The one decision that matters here (Part 5 controller ruling, T16C):
  // seeding "Resuming · N passages left" must never clobber a transfer
  // entry that is already live - a real queue event may have beaten the
  // Studio-open check to it, or the previous move's 'done' entry may still
  // be mid-exit. Everything else about the input is eligible (a
  // reservation held by this exact device, with outbox work still
  // waiting), so `hasEntry` is the only thing this test varies.
  it('seeds a plan when nothing is live yet, but refuses once an entry already exists or the book is tombstoned', () => {
    const input = {
      reservation: { kind: 'move-to-cloud', deviceId: 'device-a', bytes: 900 },
      deviceId: 'device-a',
      outboxChunkIds: ['c3', 'c4'],
      lineChunkIds: ['c1', 'c2', 'c3', 'c4'],
      hasEntry: false,
      tombstoned: false,
      // c1's rendition is 100 bytes smaller than the server actually holds
      // for it (300) here on purpose - not because that happens, but so
      // the assertion below can only pass if doneBytes is genuinely SUMMED
      // from serverSizes, not merely copied from reservation.bytes or left
      // at 0.
      serverSizes: { c1: 300, c2: 250 },
    }

    expect(planResumeSeed(input)).toEqual({
      totalBytes: 900,
      doneBytes: 550,
      finished: ['c1', 'c2'],
      left: 2,
    })

    expect(planResumeSeed({ ...input, hasEntry: true })).toBeNull()

    // Fix round 1 (controller ruling): a tombstoned book - Cancel pressed,
    // nothing since has lifted it - must not be resurrected by a stale
    // reload's resume seed, the same clobber `hasEntry` already refuses.
    expect(planResumeSeed({ ...input, tombstoned: true })).toBeNull()

    // Part 5 final review, I2: a generate-to-cloud reservation's bytes are
    // the run's own estimate, while `finished` spans the whole book - the
    // seed would print a byte figure and a count that describe nothing.
    // Only a move-to-cloud is resumed.
    expect(
      planResumeSeed({ ...input, reservation: { ...input.reservation, kind: 'generate-to-cloud' } }),
    ).toBeNull()
  })
})
