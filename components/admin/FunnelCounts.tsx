import { FUNNEL_EVENTS, type FunnelEvent } from '@/lib/log/funnel'
import { funnelCounts, type FunnelDay } from '@/lib/log/funnel-counts'

const DAYS = 14

/** Column heads short enough for twelve of them to share a row; the full name rides in the title. */
const SHORT: Record<FunnelEvent, string> = {
  'funnel.upload_started': 'start',
  'funnel.upload_succeeded': 'done',
  'funnel.upload_failed': 'failed',
  'funnel.duplicate_blocked': 'dupe',
  'funnel.second_book_uploaded': '2nd book',
  'funnel.model_download_started': 'dl start',
  'funnel.model_download_completed': 'dl done',
  'funnel.first_passage_generated': '1st audio',
  'funnel.first_play': '1st play',
  'funnel.played_2_minutes': '2 min',
  'funnel.note_created': 'note',
  'funnel.focus_mode_entered': 'focus',
}

const cell = 'py-1.5 pr-4 text-right font-code text-[11px] tnum'

/**
 * Counts of each funnel event per UTC day, newest day first. Server-rendered
 * from the funnel_events table (durable, unlike the ring below it), and only
 * ever rendered by the admin-gated /logs page.
 */
export async function FunnelCounts() {
  let days: FunnelDay[] | null = null
  try {
    days = await funnelCounts(DAYS)
  } catch {
    // The page's other half works without the database; say so rather than
    // taking the whole viewer down with it.
  }

  return (
    <section aria-labelledby="funnel-heading" className="mb-10">
      <h2
        id="funnel-heading"
        className="font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.01em] text-ink"
      >
        Funnel, last {DAYS} days
      </h2>
      {days === null ? (
        <p className="mt-3 font-text text-[0.9375rem] text-ink-faint">Funnel counts could not be read.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[44rem] border-collapse text-left">
            <thead>
              <tr className="border-b border-rule-strong">
                <th
                  scope="col"
                  className="py-2 pr-4 font-text text-[0.8125rem] font-semibold text-ink-soft"
                >
                  day (UTC)
                </th>
                {FUNNEL_EVENTS.map((e) => (
                  <th
                    key={e}
                    scope="col"
                    className="py-2 pr-4 text-right font-text text-[0.8125rem] font-semibold text-ink-soft"
                  >
                    <abbr title={e} className="no-underline">
                      {SHORT[e]}
                    </abbr>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-b border-rule">
                  <th
                    scope="row"
                    className="whitespace-nowrap py-1.5 pr-4 text-left font-code text-[11px] font-normal text-ink-soft tnum"
                  >
                    {d.day}
                  </th>
                  {FUNNEL_EVENTS.map((e) => (
                    <td key={e} className={`${cell} ${d.counts[e] === 0 ? 'text-ink-faint' : 'text-ink'}`}>
                      {d.counts[e]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-rule-strong">
                <th
                  scope="row"
                  className="py-1.5 pr-4 text-left font-text text-[0.8125rem] font-semibold text-ink-soft"
                >
                  total
                </th>
                {FUNNEL_EVENTS.map((e) => {
                  const total = days.reduce((sum, d) => sum + d.counts[e], 0)
                  return (
                    <td
                      key={e}
                      className={`${cell} font-semibold ${total === 0 ? 'text-ink-faint' : 'text-ink'}`}
                    >
                      {total}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  )
}
