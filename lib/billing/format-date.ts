/**
 * A date in UTC, the zone the account pages and the limit sheet have always
 * used. `en` reads as British English (3 November 2027), the order the
 * English pages have always shown.
 */
export function formatUtcDate(date: string | Date, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(date).toLocaleDateString(locale === 'en' ? 'en-GB' : locale, { ...options, timeZone: 'UTC' })
}
