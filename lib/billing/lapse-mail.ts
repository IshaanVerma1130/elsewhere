import { BRAND } from '@/lib/brand'
import { LEGAL } from '@/lib/legal'
import { siteOrigin, type Mail } from '@/lib/billing/lapse-text'
import type { SendMail } from '@/lib/billing/lapse'
import { mailHtml } from '@/lib/mail/html'

/**
 * Hands one message to Resend's HTTP API, the way lib/feedback/send.ts does
 * and from the same FEEDBACK_FROM address (a domain verified in Resend).
 *
 * Throws on anything but success, because the lapse job treats a thrown
 * send as "not sent" and gives the stamp back to try again tomorrow.
 */
export const sendLapseMail: SendMail = async (to, subject, text, opts) => {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) throw new Error('RESEND_API_KEY is not set')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      // A repeat of the same mail (a send that landed but whose stamp did not) is answered, not sent again.
      ...(opts?.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
    },
    // A hung request must not hold the job, or the row lock under the send, open.
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      from: process.env.FEEDBACK_FROM || `${BRAND.name} <feedback@listenelsewhere.com>`,
      to: [to],
      subject,
      text,
      html: mailHtml(subject, text),
    }),
  })
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
}

/**
 * "$96.00" from Paddle's "9600" and "USD": Paddle writes amounts in the
 * smallest unit, and how many decimals a currency has is Intl's to say.
 * Null for anything that does not parse, so the mail falls back to words
 * rather than a wrong figure.
 */
export function formatCharge(charge: { total: string; currencyCode: string } | null): string | null {
  if (!charge) return null
  const minor = Number(charge.total)
  if (!Number.isFinite(minor) || minor <= 0) return null
  try {
    const money = new Intl.NumberFormat('en', { style: 'currency', currency: charge.currencyCode })
    return money.format(minor / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2))
  } catch {
    return null
  }
}

/**
 * The reminder sent about 30 days before a yearly renewal, which the
 * auto-renewal rules in California and several other states require: the
 * product, the amount and date of the charge, and how to cancel.
 *
 * `charge` is Paddle's own number for the next renewal. Without one (Paddle
 * could not say, or the renewal is a trial or $0) the mail states the date
 * and makes no claim about an amount, rather than print a figure that may
 * be stale or promise a charge that is not coming.
 */
export function renewalMail(renewsOn: Date, charge: { total: string; currencyCode: string } | null): Mail {
  const on = renewsOn.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const amount = formatCharge(charge)
  const renews = amount
    ? `Your ${BRAND.name} Member plan renews on ${on}. ${amount}, tax included where it applies, will be charged then to the payment method on file.`
    : `Your ${BRAND.name} Member plan renews on ${on}.`
  return {
    subject: `Your ${BRAND.name} membership renews on ${on}`,
    text: [
      renews,
      '',
      'To cancel before then, open the profile menu, choose Account, and cancel there. You keep Member limits until the end of the period you have paid for.',
      '',
      `If you do nothing, the plan simply renews. Our refund terms are at ${siteOrigin()}/refunds.`,
      '',
      `Questions: ${LEGAL.email}`,
      '',
      BRAND.name,
    ].join('\n'),
  }
}
