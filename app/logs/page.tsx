import Link from 'next/link'
import { notFound } from 'next/navigation'
import { auth, requireUserIdOrRedirect } from '@/lib/auth'
import { isAdminEmail } from '@/lib/admin'
import { logDir } from '@/lib/log'
import { parseLogQuery } from '@/lib/log/query'
import { readLogs } from '@/lib/log/reader'
import { TopBand } from '@/components/chrome/TopBand'
import { FunnelCounts } from '@/components/admin/FunnelCounts'

export const dynamic = 'force-dynamic'

type Params = Record<string, string | string[] | undefined>

const LEVEL_CHOICES: [string, string][] = [
  ['', 'All levels'],
  ['error', 'Errors'],
  ['warn+', 'Warnings and up'],
  ['info+', 'Info and up'],
  ['debug', 'Debug only'],
]
const SINCE_CHOICES: [string, string][] = [
  ['', 'Any time'],
  ['15m', 'Last 15 minutes'],
  ['1h', 'Last hour'],
  ['6h', 'Last 6 hours'],
  ['1d', 'Last day'],
  ['7d', 'Last 7 days'],
]
const LIMIT_CHOICES = ['100', '250', '500', '1000']

const FIELD =
  'h-8 rounded-control border border-field-edge bg-ground px-2 font-code text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus)]'

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? ''
}

export default async function LogsPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireUserIdOrRedirect()
  // The log holds every user's request traces, so this is for the operator,
  // not for whoever has an account. 404 rather than 403: a 403 would
  // confirm the page is here.
  const session = await auth()
  if (!isAdminEmail(session?.user?.email, { ADMIN_EMAILS: process.env.ADMIN_EMAILS })) notFound()

  const raw = await searchParams
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(raw)) if (first(v)) params.set(k, first(v))

  const parsed = parseLogQuery(params)
  const dir = logDir(process.env)
  const page = 'query' in parsed && dir ? await readLogs(dir, parsed.query) : null
  const events = page?.events ?? []

  const older = new URLSearchParams(params)
  if (page?.nextUntil) older.set('until', page.nextUntil)

  return (
    <>
      <TopBand
        wide
        title="Logs"
        eyebrow={dir ? `${events.length} shown` : 'file logging off'}
        series={events.some((e) => e.level === 'error') ? 'failed' : 'none'}
      />

      <main className="m-rise mx-auto max-w-[96rem] px-5 pb-24 pt-8 sm:px-10">
        <FunnelCounts />

        <p className="max-w-[68ch] font-text text-[0.9375rem] leading-relaxed text-ink-soft">
          Read from the rotating log file, so a restart does not clear it. The same filters work
          on <code className="font-code text-[13px]">GET /api/logs</code>.
        </p>

        <form method="get" className="mt-5 flex flex-wrap items-end gap-2 border-b border-rule pb-4">
          <Select name="level" label="Level" value={first(raw.level)} choices={LEVEL_CHOICES} />
          <Select name="since" label="Since" value={first(raw.since)} choices={SINCE_CHOICES} />
          <Text name="event" label="Event" value={first(raw.event)} placeholder="http.* or books.*" />
          <Text name="route" label="Route" value={first(raw.route)} placeholder="books.create" />
          <Text name="requestId" label="Request id" value={first(raw.requestId)} />
          <Text name="q" label="Contains" value={first(raw.q)} />
          <Select
            name="limit"
            label="Rows"
            value={first(raw.limit) || '100'}
            choices={LIMIT_CHOICES.map((l) => [l, l])}
          />
          <button
            type="submit"
            className="press inline-flex h-8 items-center rounded-control bg-ink px-3.5 font-text text-[0.8125rem] font-semibold text-ground"
          >
            Apply
          </button>
          <Link
            href="/logs"
            className="press inline-flex h-8 items-center rounded-control px-3 font-text text-[0.8125rem] text-ink-soft hover:bg-ground-sunk hover:text-ink"
          >
            Reset
          </Link>
        </form>

        {!dir ? (
          <p className="mt-8 font-text text-[0.9375rem] text-ink-faint">
            File logging is off. Set LOG_DIR to turn it on.
          </p>
        ) : !page && !('query' in parsed) ? (
          <p role="alert" className="mt-8 font-text text-[0.9375rem] text-failed">
            {'error' in parsed ? parsed.error : ''}
          </p>
        ) : events.length === 0 ? (
          <p className="mt-8 font-text text-[0.9375rem] text-ink-faint">Nothing matches these filters.</p>
        ) : (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse text-left">
              <thead>
                <tr className="border-b border-rule-strong">
                  {['time', 'level', 'event', 'detail'].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className="py-2 pr-4 font-text text-[0.875rem] font-semibold text-ink"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {events.map((e, i) => (
                  <tr key={i} className="border-b border-rule align-top">
                    <td className="whitespace-nowrap py-2 pr-4 font-code text-[11px] text-ink-faint tnum">
                      {String(e.ts ?? '')}
                    </td>
                    <td className="py-2 pr-4">
                      {/* Marked as well as coloured: a level has to survive a
                          greyscale screenshot pasted into an issue. */}
                      <span className="inline-flex items-center gap-1.5 font-code text-[11px]">
                        <span
                          aria-hidden
                          className={`inline-block h-2 w-[3px] ${
                            e.level === 'error'
                              ? 'bg-failed'
                              : e.level === 'warn'
                                ? 'bg-cut'
                                : 'bg-rule-strong'
                          }`}
                        />
                        <span className={e.level === 'error' ? 'font-semibold text-failed' : 'text-ink-soft'}>
                          {e.level}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 pr-4 font-code text-[11px] text-ink">{e.event}</td>
                    <td className="py-2 pr-4 font-code text-[11px] text-ink-soft">
                      {e.msg ?? (e.err ? (e.err as { message: string }).message : '')}
                      {/* Everything else the event carries - route, status,
                          duration, ids, an upstream error's cause - so a row
                          is never a bare "error" with nothing to go on. */}
                      <EventFields event={e} />
                      {e.err && (e.err as { stack?: string }).stack && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-ink-faint hover:text-ink">
                            stack
                          </summary>
                          <pre className="mt-1 max-w-2xl overflow-x-auto whitespace-pre-wrap text-ink-faint">
                            {(e.err as { stack?: string }).stack}
                          </pre>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {page?.hasMore ? (
              <Link
                href={`/logs?${older.toString()}`}
                className="press mt-4 inline-flex h-8 items-center rounded-control border border-rule px-3.5 font-text text-[0.8125rem] text-ink hover:border-rule-strong hover:bg-ground-sunk"
              >
                Older →
              </Link>
            ) : null}
          </div>
        )}
      </main>
    </>
  )
}

/** Shown in the time, level and event columns, or as the message above. */
const SHOWN = new Set(['ts', 'level', 'event', 'msg', 'stack'])

function fieldText(value: unknown): string {
  if (value === null || value === undefined) return String(value)
  if (typeof value === 'object') {
    // An error's stack has its own disclosure; everything else in it is short.
    const { stack: _stack, ...rest } = value as Record<string, unknown>
    return JSON.stringify(rest)
  }
  return String(value)
}

function EventFields({ event }: { event: Record<string, unknown> }) {
  const fields = Object.entries(event).filter(([k, v]) => !SHOWN.has(k) && v !== undefined)
  if (fields.length === 0) return null
  return (
    <dl className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-ink-faint">
      {fields.map(([k, v]) => (
        <div key={k} className="break-all">
          <dt className="inline">{k}=</dt>
          <dd className="inline text-ink-soft">{fieldText(v)}</dd>
        </div>
      ))}
    </dl>
  )
}

function Select({
  name,
  label,
  value,
  choices,
}: {
  name: string
  label: string
  value: string
  choices: [string, string][]
}) {
  return (
    <label className="flex flex-col gap-1 font-text text-[0.875rem] font-semibold text-ink">
      {label}
      <select name={name} defaultValue={value} className={FIELD}>
        {choices.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}

function Text({
  name,
  label,
  value,
  placeholder,
}: {
  name: string
  label: string
  value: string
  placeholder?: string
}) {
  return (
    <label className="flex flex-col gap-1 font-text text-[0.875rem] font-semibold text-ink">
      {label}
      <input name={name} defaultValue={value} placeholder={placeholder} className={`${FIELD} w-40`} />
    </label>
  )
}
