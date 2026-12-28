import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// This app has NO middleware (it was removed as Edge-runtime incompatible),
// so a per-handler requireUserId()/requireUserIdOrRedirect() call is the
// ONLY thing standing between a route and an unauthenticated request.
// That was audited by hand once; this test turns the audit into a standing
// invariant so a future route can't ship unguarded without a test failure
// pointing straight at it.

const APP_DIR = path.resolve(__dirname, '..')

// Each entry names a route/page that is intentionally public, with a reason.
const ALLOWLIST = new Set<string>([
  'app/layout.tsx', // root layout: renders no user data itself
  // Public on purpose: the landing page. It reads no session and renders
  // one static bundle from public/ for everyone, signed in or not. No
  // account data reaches it.
  'app/page.tsx',
  'app/(auth)/signin/page.tsx', // the sign-in screen itself
  'app/api/auth/[...nextauth]/route.ts', // the auth endpoint that issues sessions
  // Public on purpose: the point of the sample is that a stranger hears
  // the product before being asked for anything. It reads one static
  // bundle from public/ and touches no account, no database and no
  // per-user storage.
  'app/try/page.tsx',
  // Public on purpose: the format and use-case pages exist to be found by
  // search. They render static copy from lib/landing/format-pages.ts and
  // touch no account, no database and no per-user storage.
  'app/read/[slug]/page.tsx',
  // Public on purpose, for the same reason: guides, written in lib/content/articles.ts.
  'app/guides/[slug]/page.tsx',
  // And comparisons with other apps, from lib/content/comparisons.ts.
  'app/compare/[slug]/page.tsx',
  // Public by obligation, not by choice. Terms, privacy, the refund policy and the copyright
  // policy have to be readable by someone deciding whether to sign up -
  // and Google's OAuth policy requires the privacy policy to be reachable
  // without signing in. They render no user data.
  'app/terms/page.tsx',
  'app/privacy/page.tsx',
  'app/refunds/page.tsx',
  'app/dmca/page.tsx',
  // Public on purpose: Paddle's domain review and every prospective member
  // need to read the prices signed out. It reads the session only to show a
  // signed-in account its own plan (scoped by userId); signed out it renders
  // static copy and no account data.
  'app/pricing/page.tsx',
  // Public on purpose: what changed in each release, for anyone deciding
  // whether to sign up. Static copy from lib/changelog/entries.ts; no
  // account, no database.
  'app/changelog/page.tsx',
  // Public on purpose: an uptime monitor cannot sign in, and the
  // response carries a status and nothing else.
  'app/api/health/route.ts',
  // Public on purpose: Paddle has no session. The handler verifies the
  // webhook signature against the raw body before it touches anything.
  'app/api/webhooks/paddle/route.ts',
  // Public on purpose: the Store is Project Gutenberg's catalogue, which a
  // stranger and a search engine may browse. The pages read the session
  // only to mark a signed-in reader's own books (scoped by userId); signed
  // out they render no account data and every Library action is a link to
  // sign in. Search is read-only Gutendex data, limited per IP. Adding,
  // saving and everything else that writes stay behind requireUserId().
  'app/store/(browse)/page.tsx',
  'app/store/book/[id]/page.tsx',
  // Hand-written Store pages, from lib/store/curation.ts: an author and a short list, for the same strangers.
  'app/store/author/[slug]/page.tsx',
  'app/store/list/[slug]/page.tsx',
  // Project Gutenberg's reading lists, from lib/store/shelves.ts.
  'app/store/shelves/page.tsx',
  'app/api/store/search/route.ts',
  // The Store's cover art, for the same strangers: Gutenberg's images
  // through this origin, limited per IP. The EPUB route beside it adds a
  // book to a Library and stays guarded.
  'app/api/gutenberg/[id]/cover/route.ts',
  // Public on purpose: the site described for AI crawlers, built from the
  // same static tables as the public pages. No account, no database.
  'app/llms.txt/route.ts',
  'app/llms-full.txt/route.ts',
  'app/ai.txt/route.ts',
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
