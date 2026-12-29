import { describe, it, expect } from 'vitest'
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match'
import nextConfig from '@/next.config'

/** The headers a path is served with: every matching rule in order, the last one to name a header winning. */
async function served(path: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const rule of await nextConfig.headers!()) {
    if (!getPathMatch(rule.source)(path)) continue
    for (const { key, value } of rule.headers) out[key.toLowerCase()] = value
  }
  return out
}

describe('book pictures', () => {
  // The image route set its own sandbox policy, and Next never sent it: a
  // header next.config.ts has already put on a response is not replaced by
  // the route's. A script in a book's SVG ran on our origin when the
  // picture's address was opened.
  it('are served sandboxed, so a script in a book SVG cannot run on our origin', async () => {
    const policy = (await served('/api/images/0b0e6c1e-3a52-4f0e-9a43-6a6a2b1d9c11'))['content-security-policy']
    const directives = policy.split(';').map((d) => d.trim())
    // Bare `sandbox`: any allow-scripts or allow-same-origin would undo it.
    expect(directives).toContain('sandbox')
    expect(directives).toContain("default-src 'none'")
  })
})
