import { describe, it, expect } from 'vitest'
import { deviceLabel } from '../device'

describe('deviceLabel', () => {
  it('names the browser and OS from a user agent, and falls back when neither is recognised', () => {
    const chromeMac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36'
    expect(deviceLabel(chromeMac)).toBe('Chrome on macOS')
    expect(deviceLabel('curl/8.4.0')).toBe('A browser on this device')
  })
})
