import { getTranslations } from 'next-intl/server'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { LegalPage } from '@/components/legal/LegalPage'
import { LEGAL } from '@/lib/legal'

export async function generateMetadata() {
  const t = await getTranslations('legal')
  return { title: t('refunds.meta.title') }
}

/**
 * The refund promise is one sentence (14 days from the first payment) and
 * the rest of this page is what that sentence does to the account. The
 * timeline repeats the one in the terms on purpose: a reader asking for a
 * refund should not have to find out elsewhere what happens next.
 */
export default function RefundsPage() {
  const t = useTranslations('legal')
  return (
    <LegalPage page="refunds" updated={LEGAL.updated}>
      <p>
        This page covers the Member subscription, monthly or yearly. Free costs nothing and has
        nothing to refund. Paddle.com is the merchant of record and reseller for every purchase,
        and takes the payment; we ask Paddle to make the refund.
      </p>

      <h2>{t('refunds.headings.refundsRequest')}</h2>
      <p>
        You can ask for a refund within <strong>14 days of your first payment</strong>. It is the
        same for a monthly subscription and a yearly one. The 14 days start with the first
        payment, not with a later renewal.
      </p>
      <p>
        If you are in the UK and on a yearly plan, you can also ask for a refund within{' '}
        <strong>14 days after each yearly renewal</strong>. The refund then works the same way:
        Member access ends at once and the same 14-day timeline applies, as described below.
      </p>
      <p>
        To ask, write to <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>, or reply to the
        receipt Paddle emailed you. Use the email address you bought with, so we can find the
        payment.
      </p>
      <p>
        After those 14 days a payment is not refunded under this policy. You can still cancel at
        any time, and a cancellation takes effect at the end of the period you have paid for, so
        you keep Member access until then. Nothing here limits any right to a refund that the law
        gives you where you live.
      </p>

      <h2>{t('refunds.headings.whatHappensYour')}</h2>
      <p>
        <strong>A refund ends your Member access at once.</strong> There is no grace period: your
        account moves straight to the Free limits, which are 5 books, 20 hours of narration a month
        and 1 GB of cloud audio.
      </p>
      <p>
        Nothing is deleted that day. The same 14-day timeline applies as when any membership ends,
        counted from the day of the refund:
      </p>
      <ul>
        <li>
          <strong>Day 0.</strong> The Free limits apply, and we email you what happens and when.
        </li>
        <li>
          <strong>Day 7 and day 13.</strong> We email you again. The day 13 email lists which books
          and how much cloud audio will be removed.
        </li>
        <li>
          <strong>Day 14.</strong> Your account keeps its 5 newest books, counted by when they were
          added, and the other books are deleted. If the cloud audio of the books you kept is still
          over 1 GB, the cloud audio of whole books is then removed, the oldest-added first, until
          the account is within 1 GB.
        </li>
      </ul>
      <p>
        Audio saved on your devices for the books you keep is never touched. A removed book&rsquo;s audio is cleared from a device the next time it opens your library, so export it first, as an M4B from the book&rsquo;s Audio Studio. Subscribing again after day 14 restores the Member limits, not the books or
        cloud audio that were removed. The <Link href="/terms">terms</Link> describe the same timeline.
      </p>

      <h2>{t('refunds.headings.billingQuestions')}</h2>
      <p>
        Paddle is the seller, so it handles payments, tax, invoices and payment methods, and you
        can contact it about a charge. We never see your card details. For anything about this
        policy, write to <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>.
      </p>
    </LegalPage>
  )
}
