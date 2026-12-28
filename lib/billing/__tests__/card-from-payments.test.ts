import { describe, it, expect } from 'vitest'
import { cardFromPayments } from '../paddle-api'

const card = (last4: string) => ({ type: 'visa', last4, expiryMonth: 8, expiryYear: 2028 })
const attempt = (status: string, c: ReturnType<typeof card> | null) => ({ status, methodDetails: { card: c } })

describe('cardFromPayments', () => {
  // Regression: the account page said "No card is saved with us" straight
  // after a card payment, because Paddle lists saved methods only when the
  // buyer opts in. The card that paid is on the transaction instead.
  it('names the card on the newest payment that went through, not a failed retry or PayPal', () => {
    const newestFirst = [
      { payments: [attempt('error', card('0002'))] },
      { payments: [{ status: 'captured', methodDetails: { card: null } }] },
      { payments: [attempt('captured', card('4242'))] },
      { payments: [attempt('captured', card('1111'))] },
    ]

    expect(cardFromPayments(newestFirst)).toEqual({ brand: 'visa', last4: '4242', expiryMonth: 8, expiryYear: 2028 })
    expect(cardFromPayments([])).toBeNull()
  })
})
