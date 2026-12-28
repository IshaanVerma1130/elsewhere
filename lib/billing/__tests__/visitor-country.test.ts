import { describe, it, expect } from 'vitest'
import { visitorCountry } from '../visitor-country'

const headers = (h: Record<string, string>) => ({ get: (name: string) => h[name] ?? null })

describe('visitorCountry', () => {
  // Regression guard: Vercel and Cloudflare send XX / T1 for "unknown". Passed
  // to Paddle as a country code it prices the visitor for a place that does
  // not exist; absence lets Paddle locate them by IP instead.
  it.each(['XX', 'T1', '', 'USA'])('treats %j as no country', (value) => {
    expect(visitorCountry(headers({ 'x-vercel-ip-country': value }))).toBeUndefined()
  })

  it('returns a real code, whichever proxy supplied it', () => {
    expect(visitorCountry(headers({ 'cf-ipcountry': 'gb' }))).toBe('GB')
  })
})
