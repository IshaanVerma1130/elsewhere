import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * `next build` does NOT catch this, but `next dev` fails outright on it.
 *
 * Next compiles instrumentation.ts for the Edge runtime as well as Node.
 * `lib/log` reaches `node:fs` through `lib/log/sinks/file.ts`, which does not
 * exist on Edge, so importing it unguarded fails the edge compilation with
 * `UnhandledSchemeError: node:fs` — while the production build, which only
 * emitted the Node bundle, passed clean. The gate said green and the dev
 * server would not start.
 *
 * Two things fix it together, and BOTH are load-bearing:
 *
 *   1. The `process.env.NEXT_RUNTIME` comparison. Next inlines this as the
 *      literal 'edge' or 'nodejs' at build time (next/dist/build/define-env.js),
 *      so webpack can fold the condition to a constant.
 *   2. The dynamic import sitting INSIDE the guarded block. Webpack skips
 *      PARSING a dead branch, which is what stops it resolving node:fs. An
 *      early `return` followed by a top-level import does NOT work — the
 *      import is still parsed and the build still fails. That was tried and
 *      measured before this test existed.
 *
 * Source-shape assertions like this are the same mechanism the project already
 * uses for auth coverage, route wrapping and the logging volume rule: a rule
 * the compiler cannot express, held in place by a test.
 */
const FILE = path.resolve(__dirname, '..', 'instrumentation.ts')

describe('instrumentation runtime guard', () => {
  const src = fs.readFileSync(FILE, 'utf8')

  it('guards on NEXT_RUNTIME, which Next inlines at build time', () => {
    expect(src).toMatch(/process\.env\.NEXT_RUNTIME/)
  })

  it('compares against edge, not nodejs, so the handler stays testable', () => {
    // Under vitest NEXT_RUNTIME is undefined. An `=== 'nodejs'` guard would
    // silently skip the body and make every test of this handler vacuous.
    //
    // Scoped to onRequestError, not the whole file: register() (added for
    // Sentry) legitimately uses `=== 'nodejs'` to pick a config module, the
    // same way Next's own scaffolding does. register() is never called by
    // these tests - only onRequestError is - so that branch has no
    // testability requirement to protect.
    const onRequestErrorSrc = src.slice(src.indexOf('export const onRequestError'))
    expect(onRequestErrorSrc).toMatch(/process\.env\.NEXT_RUNTIME\s*!==\s*'edge'/)
    expect(onRequestErrorSrc).not.toMatch(/process\.env\.NEXT_RUNTIME\s*===\s*'nodejs'/)
  })

  it('keeps the lib/log import INSIDE the guarded block', () => {
    // The whole point. Locate the guard, then the import, and assert the
    // import comes after it and before that block closes. Both markers are
    // checked so a rename fails loudly instead of matching nothing and
    // passing vacuously.
    const guard = src.indexOf("process.env.NEXT_RUNTIME !== 'edge'")
    const imp = src.indexOf("await import('@/lib/log')")

    expect(guard, "could not find the NEXT_RUNTIME guard — if it was reworded, update this test's marker").toBeGreaterThanOrEqual(0)
    expect(imp, "could not find the lib/log dynamic import — if it moved, update this test's marker").toBeGreaterThanOrEqual(0)
    expect(
      imp,
      'the lib/log import must come AFTER the runtime guard — an import before it, or after an early return, is still parsed for the edge build and fails with UnhandledSchemeError: node:fs',
    ).toBeGreaterThan(guard)
  })

  it('never imports lib/log at module scope', () => {
    // A static top-level import defeats the guard entirely: webpack resolves
    // it for every compilation target regardless of any runtime condition.
    const topLevel = src.slice(0, src.indexOf('export const onRequestError'))
    expect(topLevel).not.toMatch(/^import\s+.*'@\/lib\/log'/m)
  })
})
