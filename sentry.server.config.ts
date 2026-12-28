import * as Sentry from '@sentry/nextjs'
import { scrubEvent } from '@/lib/observability/scrub'

// Unset DSN is a no-op, so a self-hosted deployment runs without the
// vendor - the same way the database, storage and TTS layers work.
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  enabled: Boolean(process.env.SENTRY_DSN),
  // Errors only. Tracing is what turns a free tier into a bill.
  tracesSampleRate: 0,
  sendDefaultPii: false,
  beforeSend: scrubEvent,
})
