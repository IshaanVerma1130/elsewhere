// Run nightly by cron (scripts/lapse.sh) - never against the dev database.
// Mails accounts whose membership lapsed, trims them to the Free limits
// fourteen days after the first mail, and reminds yearly members before a
// renewal. THIS DELETES BOOKS: LAPSE_CLEANUP_DRY_RUN defaults to ON, and only
// the exact string `false` deletes anything.
//
// Loads .env itself for the same reason scripts/storage-sweep.mts does: a
// throwaway `node:24-alpine` container starts with only --env-file's
// exports, and this is the fallback for `npx tsx scripts/lapse.mts` run by
// hand, where nothing has loaded .env yet.
import fs from 'node:fs'
import path from 'node:path'

process.loadEnvFile?.('.env')

// docker's --env-file keeps a value's quotes, and the operator's address is
// compared as written everywhere downstream (who is skipped, who is mailed).
if (process.env.ADMIN_EMAILS) {
  process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS.split(',')
    .map((address) => address.trim().replace(/^["']+|["']+$/g, '').trim())
    .join(',')
}

// Same guard as scripts/storage-sweep.mts: this deletes files and rows, so
// a misconfigured store must refuse outright rather than "clean up" in one
// the app no longer reads.
function refuse(message: string): never {
  console.error(`refusing to run: ${message}`)
  process.exit(1)
}

// R2 outranks LOCAL_STORAGE_DIR, exactly as getFileStorage() decides it. A
// partial set refuses - guessing "local" would delete from a directory the
// app stopped using.
const R2_VARS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']
const r2Missing = R2_VARS.filter((name) => !process.env[name])
if (r2Missing.length > 0 && r2Missing.length < R2_VARS.length) {
  refuse(`R2 is partially configured; missing ${r2Missing.join(', ')}`)
}

if (r2Missing.length === 0) {
  console.log('storage: r2')
} else {
  const dir = process.env.LOCAL_STORAGE_DIR
  if (!dir) refuse('neither the R2 variables nor LOCAL_STORAGE_DIR is set')
  if (!path.isAbsolute(dir)) refuse(`LOCAL_STORAGE_DIR must be an absolute path, got "${dir}"`)
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    refuse(`LOCAL_STORAGE_DIR is not an existing directory: ${dir}`)
  }
}
if (!process.env.DATABASE_URL) refuse('DATABASE_URL is not set')

// Without Paddle there are no lapsed accounts to ask about, and a half-set
// configuration could not confirm a state before deleting on it.
const { billingConfigured } = await import('../lib/billing/config')
if (!billingConfigured()) refuse('billing is not configured')
// The warnings must go out before anything is deleted; with no way to send
// them, nothing should run.
if (!process.env.RESEND_API_KEY) refuse('RESEND_API_KEY is not set')


try {
  const { runLapse, lapseDryRun } = await import('../lib/billing/lapse')
  const { dryRun, warning } = lapseDryRun(process.env.LAPSE_CLEANUP_DRY_RUN)
  if (warning) console.warn(warning)
  const { sendRenewalReminders } = await import('../lib/billing/renewal-reminder')
  const { sendLapseMail } = await import('../lib/billing/lapse-mail')
  const { getSubscriptionState, listCustomerSubscriptions } = await import('../lib/billing/paddle-api')

  const now = new Date()
  const { warned, cleaned, skipped } = await runLapse(now, {
    getSubscriptionState,
    getCustomerSubscriptions: (customerId, email) => listCustomerSubscriptions(customerId, email),
    sendMail: sendLapseMail,
    dryRun,
  })
  const reminded = await sendRenewalReminders(now, sendLapseMail)
  console.log(`warned=${warned} cleaned=${cleaned} skipped=${skipped} reminded=${reminded} dryRun=${dryRun}`)
  process.exit(0)
} catch (err) {
  console.error('lapse failed:', err instanceof Error ? err.message : err)
  process.exit(1)
}
