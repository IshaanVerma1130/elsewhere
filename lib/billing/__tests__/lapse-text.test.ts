import { describe, it, expect } from 'vitest'
import { day0Mail, day7Mail, day13Mail, removalDate } from '../lapse-text'
import { cleanupMessage, listTitles } from '../cleanup-message'
import { LEGAL } from '@/lib/legal'

const DAY = 86_400_000
const first = new Date('2026-11-01T04:30:00Z')
const nothing = { deleteBooks: [], clearAudio: [] }
const something = { deleteBooks: ['Middlemarch'], clearAudio: [] }

describe('the lapse mails', () => {
  // Regression guard: a last-chance mail that goes out late (the job was
  // down) used to promise "14 days after the first mail", which can be
  // tomorrow or already past. The cleanup waits 20 hours after this mail,
  // so the date it states is never earlier than that.
  it('never promises a removal date earlier than the cleanup will wait', () => {
    const sentOnDay16 = new Date(first.getTime() + 16 * DAY)

    expect(removalDate(first, first).toISOString()).toBe('2026-11-15T04:30:00.000Z')
    expect(removalDate(first, sentOnDay16).toISOString()).toBe('2026-11-18T00:30:00.000Z')
    const mail = day13Mail('ended', first, sentOnDay16, something)
    expect(mail.text).toContain('From 18 November 2026')
    expect(mail.text).not.toContain('15 November')
  })

  it('does not threaten a removal when nothing would be removed', () => {
    for (const mail of [day0Mail('ended', first, nothing), day7Mail('ended', first, first, nothing), day13Mail('ended', first, first, nothing)]) {
      expect(mail.text).toContain('nothing')
      expect(mail.text).not.toMatch(/remove the rest|restores Member limits|Last chance/)
    }
    expect(day0Mail('ended', first, something).text).toContain('Resubscribing after 15 November 2026 restores Member limits')
  })

  it('says audio on a device is cleared for a removed book, not that it is never touched', () => {
    expect(day0Mail('ended', first, something).text).toContain('cleared from a device the next time it opens your library')
  })
})

describe('how each kind of lapse is told to keep Member', () => {
  // Paddle's portal cannot resume a paused subscription, and subscribing again
  // would make a second one; a lapsed reader is pointed to Account only for a
  // payment to mend.
  it('sends a paused member to write to us, a failed payment to Account, and only an ended one to /pricing', () => {
    const paused = day0Mail('paused', first, something).text
    expect(paused).toContain(`write to ${LEGAL.email} and we will resume your membership`)
    expect(paused).not.toMatch(/\/pricing|Account|Resubscrib/)

    const failed = day0Mail('payment_failed', first, something).text
    expect(failed).toContain('update your payment method (profile menu, then Account)')
    expect(failed).not.toContain('/pricing')
    expect(day13Mail('payment_failed', first, first, nothing).text).toContain('update your payment method (profile menu, then Account)')

    expect(day0Mail('ended', first, something).text).toContain('/pricing')
    expect(day0Mail('ended', first, something).text).not.toContain('Account')
  })
})

describe('the library banner wording', () => {
  it('follows the current plan, drops a zero clause, and lists at most five titles', () => {
    const removed = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect(cleanupMessage({ deletedBooks: removed, clearedAudio: ['x'], member: false })).toBe(
      'Your membership ended, so this account is back on Free. 7 books were removed and 1 book’s cloud audio was cleared.',
    )
    expect(cleanupMessage({ deletedBooks: [], clearedAudio: ['x', 'y'], member: true })).toBe(
      'Your earlier membership ended, so 2 books’ cloud audio was cleared.',
    )
    expect(listTitles(removed)).toBe('a, b, c, d, e and 2 more')
  })
})
