import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// This app has NO middleware,
// so a per-handler requireUserId()/requireUserIdOrRedirect() call is the
// ONLY thing standing between a route and an unauthenticated request.
// That was audited by hand once; this test turns the audit into a standing
// invariant so a future route can't ship unguarded without a test failure
// pointing straight at it.

const APP_DIR = path.resolve(__dirname, '..')

// Each entry names a route/page that is intentionally public, with a reason.
const ALLOWLIST = new Set<string>([
  'app/layout.tsx', // root layout: renders no user data itself
  'app/(auth)/signin/page.tsx', // the sign-in screen itself
  // Public on purpose: an uptime monitor cannot sign in, and the
  // response carries a status and nothing else.
  'app/api/health/route.ts',
])

function findRouteAndPageFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...findRouteAndPageFiles(fullPath))
    } else if (entry.isFile() && (entry.name === 'route.ts' || entry.name === 'page.tsx')) {
      results.push(fullPath)
    }
  }
  return results
}

// Match the actual call, not a bare mention. `\b` before the name plus a
// literal `(` after it means REQUIRE_USER_ID_CALL cannot match inside
// "requireUserIdOrRedirect(" (the character right after "requireUserId" there
// is "O", not "("), so the two checks are mutually exclusive by construction.
const REQUIRE_USER_ID_CALL = /\brequireUserId\(/
const REQUIRE_USER_ID_OR_REDIRECT_CALL = /\brequireUserIdOrRedirect\(/

describe('auth coverage', () => {
  it('guards every page.tsx with requireUserIdOrRedirect() and every route.ts with requireUserId(), unless allowlisted', () => {
    const files = findRouteAndPageFiles(APP_DIR)
    expect(files.length).toBeGreaterThan(0)

    const wrongVariant: string[] = []
    const unguarded: string[] = []
    for (const absPath of files) {
      const relPath = path.relative(path.resolve(APP_DIR, '..'), absPath)
      if (ALLOWLIST.has(relPath)) continue

      const content = fs.readFileSync(absPath, 'utf8')
      const isPage = path.basename(absPath) === 'page.tsx'
      const hasRedirectingGuard = REQUIRE_USER_ID_OR_REDIRECT_CALL.test(content)
      const hasThrowingGuard = REQUIRE_USER_ID_CALL.test(content)

      if (isPage) {
        // A page.tsx renders straight to the browser: the throwing variant
        // would surface a Next.js error page to a logged-out visitor instead
        // of sending them to /signin, so only the redirecting variant counts.
        if (hasRedirectingGuard) continue
        if (hasThrowingGuard) wrongVariant.push(`${relPath} (uses requireUserId(), needs requireUserIdOrRedirect())`)
        else unguarded.push(relPath)
      } else {
        // A route.ts has no page to redirect from: it must throw so the
        // caller gets a 401, not a silent 3xx a fetch() caller can't follow.
        if (hasThrowingGuard) continue
        if (hasRedirectingGuard) wrongVariant.push(`${relPath} (uses requireUserIdOrRedirect(), needs requireUserId())`)
        else unguarded.push(relPath)
      }
    }

    if (wrongVariant.length > 0) {
      throw new Error(
        `The following file(s) call the wrong auth guard variant for their kind:\n` +
          wrongVariant.map((f) => `  - ${f}`).join('\n') +
          `\n\nFix: page.tsx must call requireUserIdOrRedirect() (sends a logged-out ` +
          `visitor to /signin); route.ts must call requireUserId() (throws, so the ` +
          `caller gets a 401 instead of an unfollowable redirect).`,
      )
    }

    if (unguarded.length > 0) {
      throw new Error(
        `The following route(s)/page(s) under app/ do not call requireUserId() or ` +
          `requireUserIdOrRedirect(), so nothing prevents an unauthenticated request from ` +
          `reaching them (this app has no middleware):\n` +
          unguarded.map((f) => `  - ${f}`).join('\n') +
          `\n\nFix: add an auth guard (requireUserId() in a route handler, or ` +
          `requireUserIdOrRedirect() in a server page). If the route is genuinely public, ` +
          `add it to the ALLOWLIST in app/__tests__/auth-coverage.test.ts with a comment ` +
          `explaining why it is safe to leave unguarded.`,
      )
    }
  })
})
