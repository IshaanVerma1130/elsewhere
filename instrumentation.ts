import type { Instrumentation } from 'next'

/**
 * How long one connection attempt may take before Node gives up on that
 * address and tries the next. Node's default is 250 ms, sized for a LAN.
 * A server far from gutenberg.org (in the US) has a round trip longer than
 * that, so every attempt was cut off: gutenberg.org resolves to an IPv4
 * address and an IPv6 one, the IPv4 connect was abandoned at 250 ms, the
 * IPv6 one cannot work inside Docker, and every download and cover failed
 * in ~270 ms with "fetch failed", cause ETIMEDOUT. 2.5 s is ten times that
 * round trip and still fails over quickly when an address is really dead.
 */
const CONNECT_ATTEMPT_TIMEOUT_MS = 2_500

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const net = await import('node:net')
    net.setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_TIMEOUT_MS)
    // Set in the Docker image, so an upgrade is a new image and a restart.
    if (process.env.RUN_MIGRATIONS === 'true') await (await import('@/lib/db/migrate')).migrateDatabase()
    if (process.env.NODE_ENV === 'production') (await import('@/lib/gutenberg/search')).keepStoreWarm()
    if (process.env.NODE_ENV === 'production') (await import('@/lib/storage/sweep')).sweepDaily()
  }
}

/**
 * The catch-all behind every per-route try/catch.
 *
 * `withRoute` (lib/api/with-route.ts) logs `http.request.failed` for any
 * error a wrapped handler throws, but an error thrown while a page renders
 * or in a server action (sign-in) happens outside any route handler. Next's
 * `onRequestError` runs for those too. A wrapped handler that throws is
 * caught first by its own try/catch, so nothing is logged twice.
 *
 * Reuses the existing `http.request.failed` name rather than inventing a
 * new one: this is the same fact ("a request failed unhandled") reaching
 * the log from a different catch point, distinguished by `routeType`.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  // Next compiles this file for the Edge runtime as well as Node, and
  // lib/log reaches Node-only file-system APIs through lib/log/sinks/file.ts.
  //
  // A lazy `await import()` alone does NOT avoid that: a dynamic import is
  // still a static edge in webpack's module graph, so the file sink is BUILT
  // for the edge compilation even though this code path never runs there,
  // and the build fails with `UnhandledSchemeError: node:fs`.
  //
  // `process.env.NEXT_RUNTIME` is a DefinePlugin constant (next/dist/build/
  // define-env.js), inlined as the literal 'edge' or 'nodejs' at build time.
  // So in the edge compilation this becomes `if ('edge' === 'edge') return`
  // and everything below it — the import included — is eliminated as dead
  // code before webpack ever tries to resolve node:fs.
  //
  // Compared against 'edge' rather than 'nodejs' on purpose: under vitest the
  // variable is undefined, and an `=== 'nodejs'` guard would silently skip the
  // body and make this handler untestable.
  // The import must sit INSIDE this block, not after an early return.
  // Webpack folds the constant condition and skips PARSING the dead branch,
  // which is what stops it resolving node:fs — an early `return` leaves the
  // import at function top level, where it is still parsed and still fails.
  if (process.env.NEXT_RUNTIME !== 'edge') {
    const { getLogger } = await import('@/lib/log')

    getLogger().log({
      level: 'error',
      event: 'http.request.failed',
      route: context.routePath,
      routeType: context.routeType,
      method: request.method,
      err:
        error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : { name: 'NonError', message: String(error) },
    })
  }
}
