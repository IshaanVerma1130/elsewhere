/**
 * Where a sign-in returns to, from ?callbackUrl=. A path on this site only:
 * anything else (another origin, "//evil.example", "/\evil.example") would
 * make /signin an open redirect, so it falls back to the Library. So does a
 * control character anywhere: a browser drops tabs and newlines before it
 * reads an address, which turns "/<tab>/evil.example" into another site.
 */
export function safeCallbackPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/library'
  if (/[\u0000-\u001f\u007f]/.test(raw)) return '/library'
  return raw
}

/** The sign-in link that brings the reader back to `path` afterwards. */
export function signInHref(path: string): string {
  return `/signin?callbackUrl=${encodeURIComponent(path)}`
}
