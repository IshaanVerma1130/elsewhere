/**
 * Whether a saved card has expired. A card is good through the last day of
 * its expiry month, so a card marked 08/26 still works on 31 August 2026 and
 * is expired from 1 September (UTC, the zone the rest of the account page
 * uses for dates).
 */
export function cardExpired(card: { expiryMonth: number; expiryYear: number }, now: Date): boolean {
  return now.getTime() >= Date.UTC(card.expiryYear, card.expiryMonth, 1)
}
