import { BRAND } from '@/lib/brand'
import { LEGAL } from '@/lib/legal'
import { limits } from '@/lib/billing/caps'

/**
 * The words of the lapse mails, apart from the code that decides when each
 * goes out (lib/billing/lapse.ts), so that code reads as decisions and these
 * read as a letter.
 *
 * Plain text, short, and never a secret or a signed URL: the only links are
 * /pricing and /refunds on the public origin.
 */

/** The last mail must have been out this long before anything is deleted, so a mail sent on the day cannot be followed by a delete the same morning. */
export const LAST_WARNING_LEAD_MS = 20 * 3_600_000

export type Mail = { subject: string; text: string }

/** Why the account is back on Free: a payment that failed, a pause, or a membership that ran out. */
export type LapseReason = 'payment_failed' | 'paused' | 'ended'

/** Titles, not ids: this is read by a person. */
export type CleanupTitles = { deleteBooks: string[]; clearAudio: string[] }

/** The public origin, as the sitemap and robots.txt take it. */
export function siteOrigin(): string {
  return (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
}

const dateOf = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** One line per title; a title with a newline in it must not break the list. */
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`
const bullets = (titles: string[]) => titles.map((t) => `  - ${t.replace(/\s+/g, ' ').trim()}`).join('\n')

/** The Free allowance in words, from the same caps the app enforces. */
export function freeLimits(): string {
  const caps = limits()
  const hours = Math.round((caps.narrationMsPerMonth / 3_600_000) * 10) / 10
  const gb = Math.round((caps.cloudAudioBytes / 1_073_741_824) * 10) / 10
  return `${caps.books} books, ${hours} hours of narration a month and ${gb} GB of cloud audio`
}

function exportLine(): string {
  return 'To keep audio you have made, export it first, as an M4B from the book\u2019s Audio Studio. Audio saved on your devices for the books you keep is never touched. A removed book\u2019s audio is cleared from a device the next time it opens your library, so export it first.'
}

function signOff(): string {
  return `Questions, or this looks wrong: ${LEGAL.email}. Our refund terms are at ${siteOrigin()}/refunds.\n\n${BRAND.name}`
}

/**
 * How to keep Member. An ended membership is bought again. A failed payment
 * is mended in Account (a new subscription would leave the old one retrying).
 * A paused one cannot be resumed from Paddle's portal, and buying again would
 * make a second subscription, so the reader writes to us.
 */
function resubscribeLine(reason: LapseReason): string {
  if (reason === 'payment_failed') return 'To keep everything, update your payment method (profile menu, then Account).'
  if (reason === 'paused') return `To keep everything, write to ${LEGAL.email} and we will resume your membership.`
  return `To keep everything, resubscribe at ${siteOrigin()}/pricing.`
}

/** The same, for a mail that only says nothing needs to go. */
function getBackLine(reason: LapseReason): string {
  if (reason === 'payment_failed') return 'To get Member limits back, update your payment method (profile menu, then Account).'
  if (reason === 'paused') return `To get Member limits back, write to ${LEGAL.email} and we will resume your membership.`
  return `Resubscribe any time at ${siteOrigin()}/pricing to get Member limits back.`
}

/** What coming back after the date does and does not restore. "Resubscribing" only where that is what the reader would do. */
function afterLine(reason: LapseReason, when: string): string {
  return reason === 'ended'
    ? `Resubscribing ${when} restores Member limits, not the removed books.`
    : `Coming back ${when} restores Member limits, not the removed books.`
}

/**
 * The date the trim happens from: fourteen days after the first mail, but
 * never sooner than the cleanup's own 20-hour wait after THIS mail, so a
 * late last-chance mail does not promise a date that has already passed.
 */
export function removalDate(firstMailAt: Date, sendAt: Date): Date {
  return new Date(Math.max(firstMailAt.getTime() + 14 * 86_400_000, sendAt.getTime() + LAST_WARNING_LEAD_MS))
}

const nothingToRemove = (plan: CleanupTitles) => plan.deleteBooks.length === 0 && plan.clearAudio.length === 0

function whatHappened(reason: LapseReason): string {
  if (reason === 'payment_failed') return `We could not take your latest payment, so your ${BRAND.name} membership has stopped.`
  if (reason === 'paused') return `Your ${BRAND.name} membership has stopped, because it was paused.`
  return `Your ${BRAND.name} membership has ended.`
}

/** The paragraph the first two mails share: what happens, or plainly that nothing would. */
function whatWouldHappen(reason: LapseReason, plan: CleanupTitles, from: Date): string[] {
  if (nothingToRemove(plan)) {
    return [`As things stand nothing would need to be removed: what you have is within the Free limits.`]
  }
  return [
    `If nothing changes, from ${dateOf(from)} we keep your ${limits().books} newest books and remove the rest, and clear cloud audio until what is left fits. We will write again before then, with the exact list.`,
    '',
    afterLine(reason, `after ${dateOf(from)}`),
  ]
}

export function day0Mail(reason: LapseReason, firstMailAt: Date, plan: CleanupTitles): Mail {
  return {
    subject: `Your ${BRAND.name} membership and your library`,
    text: [
      whatHappened(reason),
      '',
      `Your account is on Free limits from today: ${freeLimits()}. Nothing has been deleted.`,
      '',
      ...whatWouldHappen(reason, plan, removalDate(firstMailAt, firstMailAt)),
      '',
      `${resubscribeLine(reason)} Everything comes back as it was.`,
      '',
      exportLine(),
      '',
      signOff(),
    ].join('\n'),
  }
}

export function day7Mail(reason: LapseReason, firstMailAt: Date, sendAt: Date, plan: CleanupTitles): Mail {
  return {
    subject: `Your ${BRAND.name} library: a reminder`,
    text: [
      `Your ${BRAND.name} account has been on Free limits for a week, and nothing has been deleted yet.`,
      '',
      ...whatWouldHappen(reason, plan, removalDate(firstMailAt, sendAt)),
      '',
      resubscribeLine(reason),
      '',
      exportLine(),
      '',
      signOff(),
    ].join('\n'),
  }
}

export function day13Mail(reason: LapseReason, firstMailAt: Date, sendAt: Date, plan: CleanupTitles): Mail {
  const from = dateOf(removalDate(firstMailAt, sendAt))
  if (nothingToRemove(plan)) {
    return {
      subject: `Your ${BRAND.name} library: nothing will be removed`,
      text: [
        `Your ${BRAND.name} account is on Free limits. As things stand, nothing needs to be removed: what you have is within them.`,
        '',
        getBackLine(reason),
        '',
        signOff(),
      ].join('\n'),
    }
  }
  const parts = [`Last chance. From ${from}, this is what we will remove from your ${BRAND.name} account.`, '']
  if (plan.deleteBooks.length > 0) {
    parts.push(`Books deleted, text and all (${plan.deleteBooks.length}):`, bullets(plan.deleteBooks), '')
  }
  if (plan.clearAudio.length > 0) {
    parts.push(
      `Books that stay, with their cloud audio cleared (${plan.clearAudio.length}). You can narrate them again within your free hours:`,
      bullets(plan.clearAudio),
      '',
    )
  }
  parts.push(
    resubscribeLine(reason),
    '',
    exportLine(),
    '',
    afterLine(reason, 'after this date'),
    '',
    signOff(),
  )
  return { subject: `Your ${BRAND.name} library: last chance before ${from}`, text: parts.join('\n') }
}

/** What the dry run sends the operator instead of deleting. Names a person, so it goes to ADMIN_EMAILS only. */
export function adminPlanMail(user: { id: string; email: string }, lapsedAt: Date | null, plan: CleanupTitles, restart = false): Mail {
  const what = restart
    ? `its last-chance notice is stale, so the next live run would re-send the last-chance notice with this list (and delete only a night after that) to ${user.email}`
    : `the next run would do this to ${user.email}`
  return {
    subject: `[dry run] lapse cleanup for ${user.email}: ${count(plan.deleteBooks.length, 'book')} to delete, ${count(plan.clearAudio.length, 'book')} to clear`,
    text: [
      `LAPSE_CLEANUP_DRY_RUN is on, so nothing was deleted. With LAPSE_CLEANUP_DRY_RUN=false ${what} (${user.id}), lapsed ${lapsedAt ? dateOf(lapsedAt) : 'on an unknown date'}.`,
      '',
      `Books to delete (${plan.deleteBooks.length}):`,
      plan.deleteBooks.length > 0 ? bullets(plan.deleteBooks) : '  (none)',
      '',
      `Books whose cloud audio would be cleared (${plan.clearAudio.length}):`,
      plan.clearAudio.length > 0 ? bullets(plan.clearAudio) : '  (none)',
    ].join('\n'),
  }
}
