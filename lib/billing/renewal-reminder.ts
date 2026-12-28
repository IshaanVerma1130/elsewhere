import { and, eq, gt, inArray, isNotNull, lte, notInArray, or, isNull, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { subscriptions, users } from '@/lib/db/schema'
import { isAdminEmail } from '@/lib/admin'
import { renewalMail } from '@/lib/billing/lapse-mail'
import { PADDLE_CALL_MS, getNextCharge, within, type NextChargeOf } from '@/lib/billing/paddle-api'
import type { SendMail } from '@/lib/billing/lapse'
import { getLogger } from '@/lib/log'

const DAY_MS = 86_400_000
/** A send that has not answered in this long counts as failed. */
const SEND_MS = 10_000

const errorOf = (err: unknown) =>
  err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) }

/** How far ahead of a renewal the reminder goes out. */
export const REMINDER_DAYS = 30

/**
 * Emails yearly Members whose renewal is within 30 days, once per period.
 *
 * Who: interval year, status active or trialing, no scheduled cancel or
 * pause (a member who has cancelled or paused is not about to be charged),
 * and a period end ahead of now and within the window that has not been
 * reminded yet. The operator has no subscription to renew and is skipped
 * like everywhere else.
 *
 * The same claim as the lapse mails (lapse.ts stampAndSend): the row is
 * locked in a transaction, the mail is sent while it is held, and
 * `renewalRemindedFor` is set to the period end only after the send
 * succeeded. A crash or a failed send leaves it unset and tomorrow retries,
 * so a reminder the law requires is never lost to a stamp that outran its
 * mail. A second run finds the row locked or already stamped. Monthly
 * members get nothing.
 *
 * The amount is Paddle's next_transaction total, never a constant.
 *
 * Returns how many reminders went out.
 */
export async function sendRenewalReminders(
  now: Date,
  sendMail: SendMail,
  nextCharge: NextChargeOf = getNextCharge,
  opts: { onlyUserIds?: string[] } = {},
): Promise<number> {
  const horizon = new Date(now.getTime() + REMINDER_DAYS * DAY_MS)
  const due = and(
    eq(subscriptions.interval, 'year'),
    inArray(subscriptions.status, ['active', 'trialing']),
    or(isNull(subscriptions.scheduledChangeAction), notInArray(subscriptions.scheduledChangeAction, ['cancel', 'pause'])),
    isNotNull(subscriptions.currentPeriodEnd),
    gt(subscriptions.currentPeriodEnd, now),
    lte(subscriptions.currentPeriodEnd, horizon),
    sql`${subscriptions.renewalRemindedFor} is distinct from ${subscriptions.currentPeriodEnd}`,
  )
  const candidates = await db
    .select({ userId: subscriptions.userId, email: users.email, subscriptionId: subscriptions.providerSubscriptionId })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(and(due, opts.onlyUserIds ? inArray(subscriptions.userId, opts.onlyUserIds) : undefined))

  let sent = 0
  for (const { userId, email, subscriptionId } of candidates) {
    if (isAdminEmail(email, { ADMIN_EMAILS: process.env.ADMIN_EMAILS })) continue
    try {
      // Paddle's own figure for this renewal, asked before the lock is taken. If it cannot say, the mail makes no claim about an amount.
      const charge = await within(nextCharge(subscriptionId), PADDLE_CALL_MS).catch((err) => {
        getLogger().log({ level: 'warn', event: 'billing.renewal_reminder.no_amount', userId, err: errorOf(err) })
        return null
      })
      const outcome = await db.transaction(async (tx) => {
        // The same conditions again, on the locked row.
        const [locked] = await tx
          .select({ renews: subscriptions.currentPeriodEnd })
          .from(subscriptions)
          .where(and(eq(subscriptions.userId, userId), due))
          .for('update', { skipLocked: true })
          .limit(1)
        if (!locked?.renews) return 'none' as const
        try {
          const mail = renewalMail(locked.renews, charge)
          await within(
            sendMail(email, mail.subject, mail.text, { idempotencyKey: `${userId}:renewal:${locked.renews.toISOString()}` }),
            SEND_MS,
          )
        } catch (err) {
          getLogger().log({ level: 'error', event: 'billing.renewal_reminder.mail_failed', userId, err: errorOf(err) })
          return 'failed' as const
        }
        await tx.update(subscriptions).set({ renewalRemindedFor: locked.renews }).where(eq(subscriptions.userId, userId))
        return 'sent' as const
      })
      if (outcome === 'sent') sent++
    } catch (err) {
      getLogger().log({ level: 'error', event: 'billing.renewal_reminder.failed', userId, err: errorOf(err) })
    }
  }
  return sent
}
