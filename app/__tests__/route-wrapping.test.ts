import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const APP = path.resolve(__dirname, '..')

// NextAuth owns its own handlers; wrapping them would change the auth
// contract for no benefit, since they are not our code.
//
// The health route is deliberately unwrapped too, but for a different
// reason (see its own file comment): an uptime monitor polling it every
// five minutes would write ~288 log lines a day into the 500-event ring
// buffer that withRoute's logging feeds, flushing out the real events
// that buffer exists to hold.
const ALLOWLIST = new Set([
  'app/api/auth/[...nextauth]/route.ts',
  'app/api/health/route.ts',
])

// The HTTP verbs Next's App Router recognizes as route handler exports.
const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

function routeFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...routeFiles(full))
    else if (e.name === 'route.ts') out.push(full)
  }
  return out
}

// Per-export check: a file-level "does withRoute appear anywhere" test would
// pass a file where only one of two exported handlers is wrapped, since its
// sibling's `withRoute(` still matches somewhere in the file. This walks each
// HTTP-verb export independently so a partially-wrapped file is caught and
// named precisely (file:VERB), not just flagged as a whole file.
function unwrappedHandlers(content: string): string[] {
  const found: string[] = []
  for (const verb of VERBS) {
    // The old, un-converted shape: `export async function GET(...)` (or, in
    // principle, a non-async `export function GET(...)` — Next.js accepts
    // both, and a hypothetical non-async handler must not slip past this
    // check just because it lacks the `async` keyword). Any in-scope file
    // still using either form is exactly what an un-conversion looks like.
    const fnForm = new RegExp(`export\\s+(?:async\\s+)?function\\s+${verb}\\s*\\(`)
    // The converted, wrapped shape: `export const GET = withRoute(`.
    const wrappedConstForm = new RegExp(`export\\s+const\\s+${verb}\\s*=\\s*withRoute\\s*\\(`)
    // Any other `export const GET = ...` that isn't the wrapped form above
    // (e.g. reassigned to a bare async function, or anything else) is also
    // unwrapped.
    const anyConstForm = new RegExp(`export\\s+const\\s+${verb}\\s*=`)

    if (fnForm.test(content)) {
      found.push(verb)
    } else if (anyConstForm.test(content) && !wrappedConstForm.test(content)) {
      found.push(verb)
    }
  }
  return found
}

describe('route wrapping', () => {
  it('wraps every exported API route handler with withRoute so nothing fails silently', () => {
    const unwrapped: string[] = []
    for (const abs of routeFiles(path.join(APP, 'api'))) {
      const rel = path.relative(path.resolve(APP, '..'), abs)
      if (ALLOWLIST.has(rel)) continue
      const content = fs.readFileSync(abs, 'utf8')
      for (const verb of unwrappedHandlers(content)) {
        unwrapped.push(`${rel}:${verb}`)
      }
    }
    expect(unwrapped).toEqual([])
  })
})
