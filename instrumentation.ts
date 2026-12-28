import type { Instrumentation } from 'next'
import * as Sentry from '@sentry/nextjs'

/**
 * Loads the Sentry config for whichever runtime this build target is -
 * but only when a DSN exists.
 *
 * `enabled: false` inside sentry.server.config.ts is NOT enough on its
 * own: @sentry/node-core's `_init()` calls `esmLoader.initializeEsmLoader()`
 * unconditionally, before `enabled` is ever read, which registers a real
 * Node ESM loader hook (import-in-the-middle) and a MessageChannel just
 * from importing and running that config - whether or not a DSN is set.
 * That is a real cost paid by the self-hosted Pi path for a vendor it
 * never uses, so the guard belongs here: if SENTRY_DSN is unset, the
 * config module is never imported, and Sentry.init() never runs at all.
 */
/**
 * How long one connection attempt may take before Node gives up on that
 * address and tries the next. Node's default is 250 ms, sized for a LAN.
 * The Pi reaches gutenberg.org (in the US) with a round trip longer than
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
    if (process.env.NODE_ENV === 'production') (await import('@/lib/gutenberg/search')).keepStoreWarm()
  }
  if (!process.env.SENTRY_DSN) return
  if (process.env.NEXT_RUNTIME === 'nodejs') await import('./sentry.server.config')
  if (process.env.NEXT_RUNTIME === 'edge') await import('./sentry.edge.config')
}

/**
 * The catch-all behind every per-route try/catch.
 *
 * `withRoute` (lib/api/with-route.ts) logs `http.request.failed` for any
 * error a wrapped handler throws — but two paths never go through it:
 *
 *   1. `app/api/auth/[...nextauth]/route.ts` is deliberately allowlisted out
 *      of `withRoute` (NextAuth owns its own handlers), so a failure there —
 *      the incident this build was commissioned over, a stale
 *      `node_modules/.cache` making every `/api/auth/*` route 500 — left
 *      nothing recorded anywhere.
 *   2. An error thrown during RSC render happens outside any route handler
 *      entirely, so no `withRoute` wrapper is ever in the call stack to
 *      catch it.
 *
 * Next 15's `onRequestError` runs for both: every route (wrapped or not)
 * AND server-component render. It is a backstop, not a replacement — a
 * `withRoute`-wrapped handler that throws is still caught first by its own
 * try/catch (which returns a 500 response), so this only fires for errors
 * that would otherwise have produced zero events.
 *
 * Reuses the existing `http.request.failed` name rather than inventing a
 * new one: this is the same fact ("a request failed unhandled") reaching
 * the log from a different catch point, distinguished by `routeType`.
 *
 * Also forwards to Sentry.captureRequestError, which is safe to call
 * unconditionally - but no longer for the reason this comment used to
 * give. It is not that sentry.*.config.ts initialised the SDK with
 * `enabled: false`; since `register()` above grew its DSN gate, those
 * configs are never imported at all when SENTRY_DSN is unset, so
 * `Sentry.init()` never ran and there is no client for these calls to
 * reach. Both of them no-op on the Pi because the SDK is uninitialised,
 * not because it is disabled. It runs for both runtimes - unlike the
 * lib/log branch below, it touches no Node-only API, so it needs no
 * guard.
 *
 * The flush is not optional. captureRequestError only enqueues, and a
 * serverless platform can freeze the function once the response is sent
 * - before the transport's POST leaves. Bounded at two seconds, and its
 * own rejection is swallowed: a reporting failure must not become the
 * error it was reporting.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  Sentry.captureRequestError(error, request, context)
  try {
    await Sentry.flush(2000)
  } catch {
    // An uninitialised SDK, a hung transport, a flush that times out:
    // none of it may propagate out of an error handler.
  }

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
