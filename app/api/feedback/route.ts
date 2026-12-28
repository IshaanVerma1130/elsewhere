import { NextResponse } from 'next/server'
import { auth, requireUserId } from '@/lib/auth'
import { isUnauthorized } from '@/lib/api/validation'
import { withRoute } from '@/lib/api/with-route'
import { LEGAL } from '@/lib/legal'
import { FEEDBACK_MAX_MESSAGE, FEEDBACK_MAX_TOTAL_BYTES, attachmentProblem } from '@/lib/feedback/limits'
import { sendFeedbackMail } from '@/lib/feedback/send'

// Headroom over the attachments for the text and the multipart framing.
const MAX_BODY_BYTES = FEEDBACK_MAX_TOTAL_BYTES + 256 * 1024

/** A header or a filename must not carry a line break into the mail. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()
const safeName = (s: string) => oneLine(s).replace(/[^\w.\- ]/g, '_').slice(0, 100) || 'attachment'

/**
 * Feedback from a signed-in reader, mailed to the operator's inbox.
 *
 * Signed-in only, so the inbox cannot be flooded by anyone with a URL, and
 * the message arrives from a known account the operator can answer. The
 * text is never logged: it is the reader's, and the mail is its record.
 */
export const POST = withRoute(
  'feedback.send',
  async (request: Request, _context: unknown, log) => {
    let userId: string
    try {
      userId = await requireUserId()
    } catch (err) {
      if (isUnauthorized(err)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      return NextResponse.json({ error: 'Authentication check failed' }, { status: 500 })
    }

    const declared = Number(request.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Attachments are too large' }, { status: 413 })
    }

    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return NextResponse.json({ error: 'Expected a form submission' }, { status: 400 })
    }

    const message = form.get('message')
    if (typeof message !== 'string' || !message.trim()) {
      return NextResponse.json({ error: 'Write a message first' }, { status: 400 })
    }
    if (message.length > FEEDBACK_MAX_MESSAGE) {
      return NextResponse.json({ error: `Keep it under ${FEEDBACK_MAX_MESSAGE} characters` }, { status: 400 })
    }
    const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0)
    const problem = attachmentProblem(files)
    if (problem) return NextResponse.json({ error: problem }, { status: 400 })

    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) return NextResponse.json({ error: 'Feedback is not set up on this server' }, { status: 503 })

    const email = (await auth())?.user?.email ?? null
    const page = form.get('page')
    const subjectTail = oneLine(message).slice(0, 60)
    try {
      await sendFeedbackMail(
        {
          to: LEGAL.email,
          replyTo: email,
          subject: `Feedback from ${email ?? 'a reader'}: ${subjectTail}`,
          text: [
            message.trim(),
            '',
            '--',
            `From: ${email ?? 'no email on file'} (${userId})`,
            `Page: ${typeof page === 'string' ? oneLine(page).slice(0, 200) : 'unknown'}`,
            `Browser: ${oneLine(request.headers.get('user-agent') ?? 'unknown').slice(0, 300)}`,
          ].join('\n'),
          attachments: await Promise.all(
            files.map(async (f) => ({ filename: safeName(f.name), content: Buffer.from(await f.arrayBuffer()) })),
          ),
        },
        apiKey,
      )
    } catch (err) {
      log.log({
        level: 'error',
        event: 'feedback.send_failed',
        userId,
        err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
      })
      return NextResponse.json({ error: 'Could not send your feedback. Try again in a moment.' }, { status: 502 })
    }

    log.log({ level: 'info', event: 'feedback.sent', userId, attachments: files.length })
    return NextResponse.json({ ok: true })
  },
  { limit: 'feedback' },
)
