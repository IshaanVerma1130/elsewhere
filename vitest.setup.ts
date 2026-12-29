import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// `@/lib/db` reads process.env.DATABASE_URL exactly once, at module scope,
// the moment it is first imported — including a static top-level import in
// a test file (e.g. `import * as prepare from '@/lib/pipeline/synthesize'`),
// which is evaluated before that file's own `beforeAll` gets a chance to
// override DATABASE_URL. Left alone, such a file would silently bind its db
// client to the real DATABASE_URL (the developer's own database) instead of
// DATABASE_URL_TEST. Overriding it here, in a setup file that vitest runs
// before any test file's modules are evaluated, protects every DB-backed
// test file — present and future — regardless of how it imports `@/lib/db`.
if (process.env.DATABASE_URL_TEST) {
  process.env.DATABASE_URL = process.env.DATABASE_URL_TEST
}

// jsdom implements no scrolling at all, so Element.prototype.scrollIntoView
// simply does not exist - any component that keeps something in view (the
// reader following the narrated line) throws the moment it renders under
// test. A no-op here rather than a stub per file, because the gap belongs to
// the environment, not to any one test. Tests that care what was scrolled
// override this locally and assert on their own recorder.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

// Nor does jsdom implement ResizeObserver, which anything that measures its
// own layout needs - the transport publishes its height so the reader's
// controls can float clear of it. A no-op that never reports is enough: the
// hooks take an initial measurement directly and only use the observer to
// notice later changes, which nothing in a test makes.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// Nor does jsdom implement media playback: HTMLMediaElement's play() and
// pause() are present, but each is a stub that logs "Not implemented" to
// the console and does nothing - which is harmless on its own, but buries
// real failures under a jsdom stack trace on every mount and unmount of
// anything that plays audio (the audition button, the transport). A no-op
// pause and a resolving play here, rather than a stub per file, because the
// gap belongs to the environment, not to any one test. Tests that care how
// playback was driven assign their own mocks in beforeEach, which overwrite
// these the same way.
if (typeof HTMLMediaElement !== 'undefined') {
  HTMLMediaElement.prototype.pause = function pause() {}
  HTMLMediaElement.prototype.play = function play() {
    return Promise.resolve()
  }
}

// And jsdom implements neither half of the object-URL API, which anything
// playing or exporting locally held audio depends on. Without these, a
// component that creates a blob URL throws during Testing Library's unmount -
// after a test's own afterEach has already restored the globals it stubbed,
// so the failure surfaces far from its cause. Tests that care what was
// created or revoked assign their own recorders over these.
if (typeof URL !== 'undefined') {
  let objectUrlCounter = 0
  URL.createObjectURL ??= () => `blob:test/${(objectUrlCounter += 1)}`
  URL.revokeObjectURL ??= () => {}
}

// AUDIO_STORAGE is retired (lib/adapters/index.ts): it is now a deprecated
// no-op that only logs a warning, kept so the owner's already-running dev
// server (which still sets it) doesn't break at boot. The suite deletes it
// anyway, purely to keep that one warn log out of every test run's output -
// nothing here depends on it being unset.
delete process.env.AUDIO_STORAGE
// R2 outranks LOCAL_STORAGE_DIR (lib/adapters/index.ts), so a development
// .env that carries real R2 credentials would send every test's writes - and
// the sweep's deletes - to the owner's bucket instead of the temp directory
// set below.
delete process.env.R2_ACCOUNT_ID
delete process.env.R2_ACCESS_KEY_ID
delete process.env.R2_SECRET_ACCESS_KEY
delete process.env.R2_BUCKET

// getFileStorage() backs book images and cloud audio on every deployment,
// so tests need a LOCAL_STORAGE_DIR - and it must never be the developer's
// real one. vitest.config loads .env into the test environment, and a
// development .env sets LOCAL_STORAGE_DIR=./storage: the same directory the
// dev server keeps its pictures in. Tests write there, and the planned
// storage sweep deletes whatever it does not recognise. So this always
// overrides, the way DATABASE_URL is always pointed at the test database,
// with a fresh temp directory per run that collides with nothing and
// leaves nothing behind in the repo.
process.env.LOCAL_STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'audiobook-test-storage-'))

// NOTE for whoever adds a test that drives a rate-limited route for real
// (i.e. without `vi.mock('@/lib/ratelimit', ...)`): truncate `rate_limits`
// in that file's own beforeEach, the way
// lib/ratelimit/__tests__/limiter.test.ts does. Buckets are rows in a real
// table keyed by a hashed IP, and a test with no `x-forwarded-for` header
// shares one key with every other such test - including one from a
// previous `vitest run` still inside the same window. `export`, at 5
// requests per 300 seconds, is the class that bites.
//
// This was briefly a GLOBAL beforeEach here. Do not reinstate it: it
// imported `@/lib/db` for all 118 test files, so every file opened a
// postgres pool whether or not it touched the database, and CI hung after
// the suite passed because those handles kept the process alive. Every
// test that currently exercises a limited route mocks the limiter, so a
// global hook protected nothing and cost that.

// Components read their words through next-intl, which wants a provider
// (client) or a request (server). Tests render them bare, so both modules
// answer from the real English catalog: a test that asserts "Sign out"
// still reads the text the page ships, and a missing key throws.
vi.mock('next-intl', async (importActual) => {
  const actual = await importActual<typeof import('next-intl')>()
  const { englishMessages, englishTranslator } = await import('./i18n/testing')
  const { createFormatter } = await import('use-intl/core')
  return {
    ...actual,
    NextIntlClientProvider: ({ children }: { children: unknown }) => children,
    useTranslations: (ns?: string) => englishTranslator(ns),
    useLocale: () => 'en',
    useMessages: () => englishMessages(),
    useFormatter: () => createFormatter({ locale: 'en' }),
  }
})
vi.mock('next-intl/server', async (importActual) => {
  const actual = await importActual<typeof import('next-intl/server')>()
  const { englishTranslator } = await import('./i18n/testing')
  const { createFormatter } = await import('use-intl/core')
  return {
    ...actual,
    getTranslations: async (arg?: string | { namespace?: string }) =>
      englishTranslator(typeof arg === 'string' ? arg : arg?.namespace),
    getLocale: async () => 'en',
    getFormatter: async () => createFormatter({ locale: 'en' }),
  }
})
