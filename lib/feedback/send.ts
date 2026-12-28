import { BRAND } from '@/lib/brand'
import { mailHtml } from '@/lib/mail/html'

export type FeedbackMail = {
  to: string
  replyTo: string | null
  subject: string
  text: string
  attachments: { filename: string; content: Buffer }[]
}

/**
 * Hands one message to Resend's HTTP API.
 *
 * A fetch rather than an SDK: it is one POST, and the app has no other
 * outbound mail to share a client with. `FEEDBACK_FROM` has to be an address
 * on a domain verified in Resend.
 */
export async function sendFeedbackMail(mail: FeedbackMail, apiKey: string): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: process.env.FEEDBACK_FROM || `${BRAND.name} <feedback@listenelsewhere.com>`,
      to: [mail.to],
      // So replying to the notification goes to the person who wrote it.
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
      subject: mail.subject,
      text: mail.text,
      html: mailHtml(mail.subject, mail.text),
      attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })),
    }),
  })
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`)
}
