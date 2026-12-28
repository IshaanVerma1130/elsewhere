import type { ErrorEvent } from '@sentry/nextjs'

/**
 * Strips everything that could carry a reader's book or identity.
 *
 * Whole-body removal rather than field matching: `POST
 * /api/books/[id]/chapters` sends entire chapters, and a denylist of
 * field names is a promise you have to keep updating. The URL stays
 * because it names the route and carries only ids.
 *
 * This does not reuse lib/log/redact.ts's `redact()`. That module
 * redacts by key NAME and by value PATTERN (secrets, tokens, URL
 * userinfo) inside an arbitrary log payload — book text isn't a
 * "secret" by any of those patterns, so run through `redact()` a
 * chapter's prose would pass through untouched under an unremarkable
 * key like `data` or `text`. What this needs instead is wholesale
 * removal of specific fields the SDK populates, which is what
 * `scrubEvent` does directly.
 *
 * The user keeps an opaque id and loses everything else, which is
 * enough to group errors by account without learning who it is.
 *
 * Also strips `vars` from every exception stack frame.
 * `@sentry/node-core`'s default integrations include
 * `localVariablesIntegration`, which walks the call stack at throw
 * time and attaches each frame's local scope to
 * `exception.values[].stacktrace.frames[].vars` — confirmed by
 * reading the installed SDK's default integration list. A frame
 * inside `lib/pipeline/ingest.ts` holds the chapter text in a local
 * variable when it throws, so without this the book reaches Sentry
 * through a field neither `request` nor `user` name.
 *
 * Deliberately NOT touched: `breadcrumbs`, `extra`, `contexts`.
 * Breadcrumbs are kept on purpose — they're exactly the context that
 * makes an error report worth having, and stripping them wholesale
 * would degrade every report to pay for a risk that isn't there today.
 * `console.*` output IS captured on the client by Sentry's default
 * console-breadcrumb integration, and there is a real call site:
 * `hooks/useAudiobookPlayer.ts` logs `console.error('Playback failed to
 * start', err)`, a DOMException from a failed `play()`, not book
 * content. The safety of leaving breadcrumbs alone rests on that
 * staying true — no `console.*` call site logging book text — which is
 * a property to preserve, not a fact about there being no such calls at
 * all. No call site sets `extra` or `contexts` today, and
 * `sendDefaultPii: false` (set in every config below) keeps the SDK
 * from attaching request bodies to breadcrumbs on its own, but the
 * same caveat applies: this is the current state, not a guarantee.
 *
 * Also not scrubbed: exception `.value` (the error message text) and
 * top-level `event.message`. No call site today interpolates chapter
 * text into an error message or a `throw new Error(...)` string, so
 * there is nothing to strip — but this is an unscrubbed surface, not a
 * verified-safe one, and the next person adding a message like
 * `` `failed to parse chapter: ${text}` `` would put book text through
 * it undetected.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data
    delete event.request.cookies
    if (event.request.headers) {
      delete event.request.headers.cookie
      delete event.request.headers.authorization
    }
  }
  if (event.user) {
    delete event.user.email
    delete event.user.username
    delete event.user.ip_address
  }
  for (const value of event.exception?.values ?? []) {
    for (const frame of value.stacktrace?.frames ?? []) {
      delete frame.vars
    }
  }
  return event
}
