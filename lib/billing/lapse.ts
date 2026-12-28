import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  audioRenditions,
  books,
  chunks,
  storageReservations,
  subscriptions,
  users,
  type AnnouncedPlan,
  type CleanupSummary,
} from '@/lib/db/schema'
import { isAdminEmail } from '@/lib/admin'
import { limits } from '@/lib/billing/caps'
import { entitlementsFor } from '@/lib/billing/entitlements'
import { PADDLE_CALL_MS, within, type CustomerSubscriptionsOf, type SubscriptionStateOf } from '@/lib/billing/paddle-api'
import {
  adminPlanMail,
  day0Mail,
  day7Mail,
  day13Mail,
  LAST_WARNING_LEAD_MS,
  type LapseReason,
  type Mail,
} from '@/lib/billing/lapse-text'
import { getLogger } from '@/lib/log'
import { NotFoundError, deleteBook } from '@/lib/pipeline/ingest'
import { NotCloudError, deleteBookAudio, deleteUnreferenced } from '@/lib/storage/home'

/**
 * What happens to an account when its membership lapses.
 *
 * Nothing is deleted at once: the account is simply on Free limits (the
 * entitlements say so from the moment lapsedAt is set). The job here sends
 * three mails and, fourteen days after the first, trims the account to the
 * Free limits. THIS DELETES PEOPLE'S BOOKS. Every condition below is a
 * guard, and each one fails towards doing nothing.
 */

const DAY_MS = 86_400_000

/** Statuses that have stopped paying. Never `active` or `trialing`. */
const LAPSED = ['past_due', 'paused', 'canceled'] as const

/** Sends one plain-text mail. `idempotencyKey` lets the provider drop a repeat of the same mail. */
export type SendMail = (to: string, subject: string, text: string, opts?: { idempotencyKey?: string }) => Promise<void>

/** A send that has not answered in this long counts as failed; the stamp is then never written and tomorrow retries. */
const SEND_MS = 10_000
/** Listing a customer's subscriptions can take a few calls. */
const LIST_MS = 10_000

/** Statuses that mean the buyer is paying, or still being retried: another subscription in one of these ends the run for that account. */
const LIVE = ['active', 'trialing', 'past_due']

export type LapseDeps = {
  getSubscriptionState: SubscriptionStateOf
  /** Every subscription Paddle holds for the customer (by id and by email), for the new-checkout check. */
  getCustomerSubscriptions: CustomerSubscriptionsOf
  sendMail: SendMail
  /** When true, mail goes out as usual but nothing is deleted, and the plan goes to ADMIN_EMAILS. */
  dryRun: boolean
}

export type LapseOptions = {
  /** Restrict the run to these accounts. For tests, so they do not depend on other rows in the shared database. */
  onlyUserIds?: string[]
}

export type LapseResult = {
  /** Mails sent to lapsed accounts. */
  warned: number
  /** Accounts trimmed. */
  cleaned: number
  /** Accounts the job meant to act on and did not: dry run, Paddle unreachable, recovered, or an error. */
  skipped: number
}

/** One book as the cleanup sees it. `cloudBytes` is stored plus reserved, the way cloudUsage counts. */
export type CleanupBook = { id: string; title: string; createdAt: Date; cloudBytes: number }
export type CleanupPlan = { deleteBooks: CleanupBook[]; clearAudio: CleanupBook[] }

/**
 * What the cleanup removes, as a pure function of the account's books.
 *
 * Keep the `keep` newest books by createdAt; delete every other. Then, over
 * the kept ones, while their cloud audio is above `quotaBytes`, clear whole
 * books' cloud audio, oldest first. A device-home book has no cloud bytes
 * and is never chosen: its audio is in a browser the server cannot reach.
 */
export function planCleanup(all: CleanupBook[], opts: { keep: number; quotaBytes: number }): CleanupPlan {
  // id breaks a tie, so two books made in the same millisecond plan the same way every run.
  const newestFirst = [...all].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
  const kept = newestFirst.slice(0, Math.max(0, opts.keep))
  const deleteBooks = newestFirst.slice(kept.length)
  let total = kept.reduce((sum, b) => sum + b.cloudBytes, 0)
  const clearAudio: CleanupBook[] = []
  for (const book of [...kept].reverse()) {
    if (total <= opts.quotaBytes) break
    if (book.cloudBytes <= 0) continue
    clearAudio.push(book)
    total -= book.cloudBytes
  }
  return { deleteBooks, clearAudio }
}

type Sub = typeof subscriptions.$inferSelect
/** A last-chance mail older than this no longer describes what a cleanup would do, and is not a warning to act on. */
export const STALE_WARNING_MS = 3 * DAY_MS

type Step = 'day0' | 'day7' | 'day13' | 'stale13' | 'cleanup'

/**
 * Which step this row is due for, counting from warned0At - the first mail
 * actually sent, never lapsedAt - and only the latest one that is due: an
 * account found 14 days into its notice gets the last-chance mail, not three
 * mails at once, and the cleanup waits for a later run.
 *
 * A last-chance stamp older than STALE_WARNING_MS is `stale13`, never
 * `cleanup`: after weeks in dry run, a long outage or a past_due account
 * that only now turned canceled, the list in that mail may be long out of
 * date, and nobody should be trimmed on the strength of it.
 */
export function dueStep(sub: Pick<Sub, 'warned0At' | 'warned7At' | 'warned13At'>, now: Date): Step | null {
  if (!sub.warned0At) return 'day0'
  const age = now.getTime() - sub.warned0At.getTime()
  if (age >= 13 * DAY_MS && !sub.warned13At) return 'day13'
  if (age >= 7 * DAY_MS && age < 13 * DAY_MS && !sub.warned7At) return 'day7'
  if (age >= 14 * DAY_MS && sub.warned13At) {
    const since = now.getTime() - sub.warned13At.getTime()
    if (since > STALE_WARNING_MS) return 'stale13'
    if (since >= LAST_WARNING_LEAD_MS) return 'cleanup'
  }
  return null
}

const errorOf = (err: unknown) =>
  err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) }

/**
 * Whether the job may delete, from LAPSE_CLEANUP_DRY_RUN. Only the exact
 * string `false` does. A quoted "false" (docker's --env-file keeps quotes)
 * stays a dry run, since quotes are not stripped for this variable on
 * purpose, and says so, so a nightly dry run is not mistaken for a live one.
 */
export function lapseDryRun(raw: string | undefined): { dryRun: boolean; warning: string | null } {
  if (raw === 'false') return { dryRun: false, warning: null }
  const quoted = raw !== undefined && /^\s*["']+\s*false\s*["']+\s*$/i.test(raw)
  return {
    dryRun: true,
    warning: quoted ? `LAPSE_CLEANUP_DRY_RUN is ${raw} with quotes, which is not the exact string false: staying in dry run` : null,
  }
}

/** ADMIN_EMAILS as the job reads it: docker's --env-file keeps a value's quotes, so they are stripped. */
export const adminAddresses = (raw: string | undefined = process.env.ADMIN_EMAILS) =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/^["']+|["']+$/g, '').trim())
    .filter(Boolean)

/** The account's books with the cloud bytes each one holds, read fresh. */
async function loadBooks(userId: string): Promise<CleanupBook[]> {
  const [rows, stored, reserved] = await Promise.all([
    db.select({ id: books.id, title: books.title, createdAt: books.createdAt }).from(books).where(eq(books.userId, userId)),
    // Cloud-home books only, and only files on the server that no reservation is still staging.
    db
      .select({ bookId: books.id, bytes: sql<number>`coalesce(sum(${audioRenditions.sizeBytes}), 0)::bigint` })
      .from(audioRenditions)
      .innerJoin(chunks, eq(chunks.id, audioRenditions.chunkId))
      .innerJoin(books, eq(books.id, chunks.bookId))
      .where(
        and(
          eq(books.userId, userId),
          eq(books.audioHome, 'cloud'),
          isNotNull(audioRenditions.storageKey),
          isNull(audioRenditions.reservationId),
        ),
      )
      .groupBy(books.id),
    db
      .select({ bookId: storageReservations.bookId, bytes: storageReservations.bytes })
      .from(storageReservations)
      .where(eq(storageReservations.userId, userId)),
  ])
  const bytes = new Map<string, number>()
  for (const r of stored) bytes.set(r.bookId, (bytes.get(r.bookId) ?? 0) + Number(r.bytes))
  for (const r of reserved) bytes.set(r.bookId, (bytes.get(r.bookId) ?? 0) + Number(r.bytes))
  return rows.map((b) => ({ ...b, cloudBytes: bytes.get(b.id) ?? 0 }))
}

async function planFor(userId: string): Promise<CleanupPlan> {
  return planCleanup(await loadBooks(userId), { keep: limits().books, quotaBytes: limits().cloudAudioBytes })
}

const titles = (plan: CleanupPlan) => ({
  deleteBooks: plan.deleteBooks.map((b) => b.title),
  clearAudio: plan.clearAudio.map((b) => b.title),
})

/**
 * What the cleanup may actually do: the fresh plan, cut down to the books
 * the day-13 mail named. A book that was never announced is never deleted,
 * whatever the fresh plan says today. No announced plan means nothing was
 * announced, so nothing is allowed.
 */
export function restrictToAnnounced(plan: CleanupPlan, announced: AnnouncedPlan | null): CleanupPlan {
  if (!announced) return { deleteBooks: [], clearAudio: [] }
  const del = new Set(announced.deleteBookIds)
  const clear = new Set(announced.clearAudioBookIds)
  return {
    deleteBooks: plan.deleteBooks.filter((b) => del.has(b.id)),
    clearAudio: plan.clearAudio.filter((b) => clear.has(b.id)),
  }
}

/**
 * The row, read fresh, if this account may be trimmed right now; null if
 * not: still lapsed, never cleaned, the notice sequence complete, not the
 * operator, and Free by the same rule the rest of the app uses. Checked
 * before the first deletion and again before each one, so a webhook that
 * lands mid-cleanup stops it at the next book.
 */
async function cleanable(userId: string, now: Date): Promise<Sub | null> {
  const [row] = await db
    .select({ sub: subscriptions, email: users.email })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(eq(subscriptions.userId, userId))
    .limit(1)
  if (!row) return null
  const { sub } = row
  if (sub.lapsedAt === null || sub.cleanedAt !== null) return null
  if (!(LAPSED as readonly string[]).includes(sub.status)) return null
  if (isAdminEmail(row.email, { ADMIN_EMAILS: process.env.ADMIN_EMAILS })) return null
  if (dueStep(sub, now) !== 'cleanup') return null
  return (await entitlementsFor(userId, now)).plan === 'free' ? sub : null
}

/**
 * Sends one lapse mail at most once, and stamps it only if it went.
 *
 * The row is locked (FOR UPDATE SKIP LOCKED) in a transaction, the mail is
 * sent while it is held, and the stamp commits only after the send
 * succeeded. So a crash, a timeout or a failed send leaves no stamp and
 * tomorrow retries, and a stamp that exists always means a mail went. A
 * second run that finds the row locked skips it; one that finds it stamped
 * finds nothing to lock. Nothing but the send happens inside the
 * transaction, so a one-connection pool cannot deadlock on it.
 */
async function stampAndSend(
  sub: Sub,
  email: string,
  column: 'warned0At' | 'warned7At' | 'warned13At',
  step: 'day0' | 'day7' | 'day13',
  now: Date,
  mail: Mail,
  send: SendMail,
  extra: Partial<typeof subscriptions.$inferInsert> = {},
): Promise<'warned' | 'skipped' | 'none'> {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ userId: subscriptions.userId })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.userId, sub.userId),
          isNull(subscriptions[column]),
          isNull(subscriptions.cleanedAt),
          isNotNull(subscriptions.lapsedAt),
          inArray(subscriptions.status, [...LAPSED]),
        ),
      )
      .for('update', { skipLocked: true })
      .limit(1)
    if (!locked) return 'none'
    try {
      // Keyed on the lapse, so a send that landed but whose stamp did not (a crash) is not mailed twice.
      const lapse = (sub.warned0At ?? sub.lapsedAt)?.toISOString() ?? 'unknown'
      await within(send(email, mail.subject, mail.text, { idempotencyKey: `${sub.userId}:${step}:${lapse}` }), SEND_MS)
    } catch (err) {
      getLogger().log({ level: 'error', event: 'billing.lapse.mail_failed', userId: sub.userId, step, err: errorOf(err) })
      return 'skipped'
    }
    await tx
      .update(subscriptions)
      .set({ [column]: now, ...extra, updatedAt: new Date() })
      .where(eq(subscriptions.userId, sub.userId))
    return 'warned'
  })
}

/** Paddle says the subscription is live again (the webhook has not told us yet): do what the webhook would. */
async function reconcileActive(userId: string, status: string): Promise<void> {
  await db
    .update(subscriptions)
    .set({
      status: status === 'trialing' ? 'trialing' : 'active',
      lapsedAt: null,
      warned0At: null,
      warned7At: null,
      warned13At: null,
      warned13Plan: null,
      cleanedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(subscriptions.userId, userId))
}

/**
 * Whether Paddle, asked just now, confirms this account has stopped paying.
 * Run before the day-13 mail and before any deletion. 'skip' for anything
 * short of a clear yes, each logged:
 *  - Paddle did not answer (never act on an unconfirmed state);
 *  - the row's own subscription is active again (and the row is brought
 *    back in line, unless this is a dry run);
 *  - a status we do not know, or for a cleanup anything but canceled or
 *    paused: past_due means Paddle is still retrying the card;
 *  - the customer has ANOTHER subscription that is active, trialing or
 *    past_due. A new checkout makes a new subscription, so the row's own
 *    id can say canceled while the buyer is paying on another.
 */
async function confirmLapse(sub: Sub, email: string, deps: LapseDeps, purpose: 'warn' | 'cleanup'): Promise<string | null> {
  const log = getLogger()
  let state: Awaited<ReturnType<SubscriptionStateOf>>
  try {
    state = await within(deps.getSubscriptionState(sub.providerSubscriptionId), PADDLE_CALL_MS)
  } catch (err) {
    log.log({ level: 'warn', event: 'billing.lapse.paddle_unavailable', userId: sub.userId, err: errorOf(err) })
    return null
  }

  if (state.status === 'active' || state.status === 'trialing') {
    if (deps.dryRun) {
      log.log({ level: 'info', event: 'billing.lapse.would_reconcile', userId: sub.userId, status: state.status })
    } else {
      await reconcileActive(sub.userId, state.status)
      log.log({ level: 'info', event: 'billing.lapse.recovered', userId: sub.userId, status: state.status })
    }
    return null
  }
  const confirmed = purpose === 'cleanup' ? ['canceled', 'paused'] : ['canceled', 'paused', 'past_due']
  if (!confirmed.includes(state.status)) {
    log.log({
      level: 'warn',
      event: state.status === 'past_due' ? 'billing.lapse.still_retrying' : 'billing.lapse.unknown_state',
      userId: sub.userId,
      status: state.status,
    })
    return null
  }

  let all: Awaited<ReturnType<CustomerSubscriptionsOf>>
  try {
    all = await within(deps.getCustomerSubscriptions(sub.providerCustomerId, email), LIST_MS)
  } catch (err) {
    log.log({ level: 'warn', event: 'billing.lapse.paddle_unavailable', userId: sub.userId, step: 'list', err: errorOf(err) })
    return null
  }
  const others = all.filter((s) => s.id !== sub.providerSubscriptionId && LIVE.includes(s.status))
  if (others.length > 0) {
    // At error level on purpose: the owner watches for this until the row can adopt the other subscription.
    log.log({
      level: 'error',
      event: 'billing.lapse.other_subscription',
      userId: sub.userId,
      subscriptionId: sub.providerSubscriptionId,
      otherSubscriptions: others.map((o) => ({ id: o.id, status: o.status })),
    })
    return null
  }
  return state.status
}

/**
 * Stores what has been removed so far. Partial progress merges only into
 * the SAME lapse (the summary carries the warned0At it belongs to); a new
 * lapse's cleanup overwrites the last one's titles and makes the banner new
 * again. `complete` also sets cleanedAt.
 */
async function recordProgress(userId: string, done: CleanupSummary, now: Date, complete: boolean, lapse: string): Promise<void> {
  const [row] = await db
    .select({ summary: subscriptions.cleanupSummary, seenAt: subscriptions.cleanupSeenAt })
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1)
  const prior = row?.summary && row.summary.lapse === lapse ? row.summary : null
  const changed = done.deletedBooks.length > 0 || done.clearedAudio.length > 0
  if (!changed && !complete) return
  // A cleanup that removed nothing has nothing to say, and must not replace
  // an earlier lapse's summary the reader has not seen yet.
  const foreign = row?.summary
  const keepsOthers =
    !changed && !prior && foreign && foreign.lapse !== lapse && row.seenAt === null && foreign.deletedBooks.length + foreign.clearedAudio.length > 0
  await db
    .update(subscriptions)
    .set({
      ...(keepsOthers
        ? {}
        : {
            cleanupSummary: {
              lapse,
              deletedBooks: [...(prior?.deletedBooks ?? []), ...done.deletedBooks],
              clearedAudio: [...(prior?.clearedAudio ?? []), ...done.clearedAudio],
            },
            // New removals are news again, even to someone who dismissed the banner for the first part.
            ...(changed || !prior ? { cleanupSeenAt: null } : {}),
          }),
      ...(complete ? { cleanedAt: now } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(subscriptions.userId, userId), isNull(subscriptions.cleanedAt)))
}

/**
 * Carries out a plan with the app's own deletes, one book at a time,
 * re-checking before each that the account is still due. Returns whether
 * every step finished. A failure leaves cleanedAt unset so tomorrow plans
 * again from what is left.
 */
async function execute(userId: string, plan: CleanupPlan, now: Date, lapse: string): Promise<boolean> {
  const done: CleanupSummary = { deletedBooks: [], clearedAudio: [] }
  let finished = false
  try {
    // Whole books first, then audio: the audio plan only names kept books.
    const steps = [
      ...plan.deleteBooks.map((book) => ({ book, kind: 'delete' as const })),
      ...plan.clearAudio.map((book) => ({ book, kind: 'clear' as const })),
    ]
    finished = true
    for (const { book, kind } of steps) {
      if (!(await cleanable(userId, now))) {
        finished = false
        break
      }
      try {
        if (kind === 'delete') {
          await deleteBook(userId, book.id)
          done.deletedBooks.push(book.title)
        } else {
          const keys = await deleteBookAudio(userId, book.id)
          await deleteUnreferenced(userId, keys)
          done.clearedAudio.push(book.title)
        }
      } catch (err) {
        // Deleted by its owner, or moved to a device, since the plan was
        // made: there is nothing on the server left to remove for it.
        if (!(err instanceof NotFoundError) && !(err instanceof NotCloudError)) throw err
      }
    }
  } catch (err) {
    finished = false
    getLogger().log({ level: 'error', event: 'billing.lapse.cleanup_failed', userId, err: errorOf(err) })
  }
  await recordProgress(userId, done, now, finished, lapse)
  return finished
}

async function cleanup(sub: Sub, email: string, now: Date, deps: LapseDeps): Promise<'cleaned' | 'skipped'> {
  const log = getLogger()
  if ((await confirmLapse(sub, email, deps, 'cleanup')) === null) return 'skipped'

  if (deps.dryRun) {
    // A stale last-chance mail is not what a live run would act on: it would send a new
    // notice with today's list, so that is the list the operator is shown.
    const restart = dueStep(sub, now) === 'stale13'
    const plan = titles(restart ? await planFor(sub.userId) : restrictToAnnounced(await planFor(sub.userId), sub.warned13Plan))
    log.log({ level: 'info', event: 'billing.lapse.dry_run_plan', userId: sub.userId, restart, plan })
    const mail = adminPlanMail({ id: sub.userId, email }, sub.lapsedAt, plan, restart)
    const admins = adminAddresses()
    // A dry run exists to be read by the operator; with nobody to read it, say so.
    if (admins.length === 0) log.log({ level: 'warn', event: 'billing.lapse.no_admin_recipients', userId: sub.userId })
    for (const to of admins) {
      try {
        await deps.sendMail(to, mail.subject, mail.text)
      } catch (err) {
        log.log({ level: 'error', event: 'billing.lapse.mail_failed', userId: sub.userId, step: 'admin_plan', err: errorOf(err) })
      }
    }
    return 'skipped'
  }

  const fresh = await cleanable(sub.userId, now)
  if (!fresh) return 'skipped'
  if (!fresh.warned13Plan) {
    // A last-chance mail with no record of what it said: nothing was announced, so nothing is removed.
    log.log({ level: 'error', event: 'billing.lapse.no_announced_plan', userId: sub.userId })
    return 'skipped'
  }
  const plan = restrictToAnnounced(await planFor(sub.userId), fresh.warned13Plan)
  log.log({ level: 'info', event: 'billing.lapse.cleanup_start', userId: sub.userId, plan: titles(plan) })
  const finished = await execute(sub.userId, plan, now, fresh.warned0At!.toISOString())
  log.log({ level: 'info', event: 'billing.lapse.cleanup_end', userId: sub.userId, finished })
  return finished ? 'cleaned' : 'skipped'
}

async function handle(sub: Sub, email: string, now: Date, deps: LapseDeps): Promise<'warned' | 'cleaned' | 'skipped' | 'none'> {
  const step = dueStep(sub, now)
  if (step === null) return 'none'
  if (step === 'cleanup') return cleanup(sub, email, now, deps)
  // Only a live run restarts the notice. A dry run goes on planning for the operator
  // and never re-mails the reader, so the first live night is the one that warns afresh.
  if (step === 'stale13' && deps.dryRun) return cleanup(sub, email, now, deps)

  // Every mail, not only the last-chance one, goes to someone who has really
  // stopped paying: a paying member must never be told their membership stopped.
  // A stale last-chance stamp is confirmed by the cleanup's rule: a past_due account (Paddle
  // still retrying) stays quietly stale instead of getting a new "last chance" every few days,
  // and the fresh notice goes out once Paddle has cancelled or paused it.
  const confirmed = await confirmLapse(sub, email, deps, step === 'stale13' ? 'cleanup' : 'warn')
  if (confirmed === null) return 'skipped'

  // The reason comes from the status Paddle just confirmed, falling back to the row's.
  const status = confirmed || sub.status
  const reason: LapseReason = status === 'past_due' ? 'payment_failed' : status === 'paused' ? 'paused' : 'ended'
  if (step === 'day0') {
    const plan = titles(await planFor(sub.userId))
    return stampAndSend(sub, email, 'warned0At', 'day0', now, day0Mail(reason, now, plan), deps.sendMail)
  }
  // The clock is the first mail's, so the dates in these mails are too.
  const first = sub.warned0At!
  if (step === 'day7') {
    const plan = titles(await planFor(sub.userId))
    return stampAndSend(sub, email, 'warned7At', 'day7', now, day7Mail(reason, first, now, plan), deps.sendMail)
  }

  // Day 13 (or a stale last-chance stamp, which restarts it): the mail that names what will go.
  if (step === 'stale13') {
    await db
      .update(subscriptions)
      .set({ warned13At: null, warned13Plan: null, updatedAt: new Date() })
      .where(and(eq(subscriptions.userId, sub.userId), eq(subscriptions.warned13At, sub.warned13At!), isNull(subscriptions.cleanedAt)))
    getLogger().log({ level: 'info', event: 'billing.lapse.restart_last_chance', userId: sub.userId })
  }
  const plan = await planFor(sub.userId)
  const announced: AnnouncedPlan = {
    deleteBookIds: plan.deleteBooks.map((b) => b.id),
    clearAudioBookIds: plan.clearAudio.map((b) => b.id),
  }
  return stampAndSend(sub, email, 'warned13At', 'day13', now, day13Mail(reason, first, now, titles(plan)), deps.sendMail, {
    warned13Plan: announced,
  })
}

/**
 * The nightly lapse job: for every account that stopped paying, send the
 * mail it is due, and on day 14 trim it to the Free limits.
 *
 * Which accounts: lapsedAt set, never cleaned, status past_due, paused or
 * canceled, and not the operator. One account's failure is logged and does
 * not stop the rest.
 */
export async function runLapse(now: Date, deps: LapseDeps, opts: LapseOptions = {}): Promise<LapseResult> {
  const result: LapseResult = { warned: 0, cleaned: 0, skipped: 0 }
  const rows = await db
    .select({ sub: subscriptions, email: users.email })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(
      and(
        isNotNull(subscriptions.lapsedAt),
        isNull(subscriptions.cleanedAt),
        inArray(subscriptions.status, [...LAPSED]),
        opts.onlyUserIds ? inArray(subscriptions.userId, opts.onlyUserIds) : undefined,
      ),
    )
  for (const { sub, email } of rows) {
    if (isAdminEmail(email, { ADMIN_EMAILS: process.env.ADMIN_EMAILS })) continue
    try {
      const outcome = await handle(sub, email, now, deps)
      if (outcome !== 'none') result[outcome]++
    } catch (err) {
      getLogger().log({ level: 'error', event: 'billing.lapse.failed', userId: sub.userId, err: errorOf(err) })
      result.skipped++
    }
  }
  return result
}
