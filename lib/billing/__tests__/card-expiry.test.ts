import { describe, it, expect } from 'vitest'
import { cardExpired } from '../card-expiry'

describe('cardExpired', () => {
  it('treats a card as good through the last day of its expiry month', () => {
    // A card marked 08/26 is still valid on 31 August; reading the month as a
    // date (1 August) would call it expired a month early and tell a member
    // with a working card to replace it.
    const card = { expiryMonth: 8, expiryYear: 2026 }
    expect(cardExpired(card, new Date('2026-08-31T23:59:00Z'))).toBe(false)
    expect(cardExpired(card, new Date('2026-09-01T00:00:00Z'))).toBe(true)
    expect(cardExpired({ expiryMonth: 12, expiryYear: 2026 }, new Date('2027-01-01T00:00:00Z'))).toBe(true)
  })
})
