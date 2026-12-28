/** `en` is the app's English; Intl reads it as US currency, which is how this has always been shown. */
const intl = (locale: string) => (locale === 'en' ? 'en-US' : locale)

/** Money from a lowest-unit amount ("500" USD is "$5"), whole amounts without the cents. */
export function formatMoney(amount: string, currency: string, locale = 'en'): string {
  const digits = new Intl.NumberFormat(intl(locale), { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  const value = Number(amount) / 10 ** digits
  return new Intl.NumberFormat(intl(locale), {
    style: 'currency',
    currency,
    ...(Number.isInteger(value) ? { minimumFractionDigits: 0 } : {}),
  }).format(value)
}

/**
 * The USD list price of Member, for when Paddle is off or refused to price the
 * visitor. Never shown while Paddle is still pricing: the visitor would read it,
 * then a different figure would replace it.
 */
export const LIST_PRICE = { monthly: '$6', yearly: '$60' } as const
