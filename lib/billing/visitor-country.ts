/**
 * The visitor's country as a proxy reports it, or undefined when none does.
 *
 * Undefined matters: Paddle.PricePreview() locates the visitor by IP when it
 * is given no country, so "unknown" must reach it as absence, never as a
 * made-up code. Vercel and Cloudflare use XX and T1 for "no idea" and Tor;
 * neither is a country Paddle can price.
 */
export function visitorCountry(headers: { get(name: string): string | null }): string | undefined {
  const raw = headers.get('x-vercel-ip-country') ?? headers.get('cf-ipcountry')
  const code = raw?.trim().toUpperCase()
  return code && /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : undefined
}
