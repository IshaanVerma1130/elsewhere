/**
 * A human-readable name for a browser, derived from its user agent.
 *
 * This is what a reader sees when the app lists which device holds a book's
 * audio ("Chrome on macOS") - not an identifier, just enough to recognise
 * one browser among a few.
 */

/** "Chrome on macOS" - enough to recognise a browser, nothing more. */
export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser'
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'this device'
  return `${browser} on ${os}`
}
