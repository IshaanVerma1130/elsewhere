import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { PageShell } from '@/components/site/PageShell'
import type { Article, ComparisonTable } from '@/lib/content/articles'
import { breadcrumbSchema } from '@/lib/site/breadcrumbs'

// `<` is escaped so no string in the data can close the script element early.
const toJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

/**
 * A guide or a comparison: the way in first, then the sections, the
 * questions and where to go next. Server HTML with no script of its own,
 * like FormatPage. The body is English whatever the interface language, so
 * the content carries `lang="en"`; the header and footer around it stay in
 * the reader's language.
 */
export function ArticlePage({
  article,
  children,
}: {
  article: Article
  /** Extra blocks between the lede and the sections (a comparison table). */
  children?: React.ReactNode
}) {
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: article.faq.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  }
  return (
    <PageShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJson(faqSchema) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toJson(breadcrumbSchema([{ name: article.h1 }])) }}
      />
      <main lang="en" className="lp-wrap pg-bottom">
        <header className="pg-hero">
          <h1 className="pg-title">{article.h1}</h1>
          <p className="pg-lead">{article.lede}</p>
          <div className="pg-actions">
            <Link href="/try" className="lp-btn ink">Try the read-along sample</Link>
            <Link href="/signin" className="lp-btn quiet">Add your own book</Link>
          </div>
        </header>

        {article.table ? <ComparisonTableView table={article.table} /> : null}

        {children}

        <div className="pg-sec pg-cols">
          {article.sections.map((s) => (
            <section key={s.heading}>
              <h2>{s.heading}</h2>
              {s.body.map((p) => (
                <p key={p}>{p}</p>
              ))}
              {s.steps ? (
                <ol className="pg-steps">
                  {s.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              ) : null}
            </section>
          ))}
        </div>

        {article.sources ? (
          <section aria-labelledby="sources-title" className="pg-sec">
            <h2 id="sources-title" className="pg-h2">Sources</h2>
            <p className="pg-note">
              What this guide says about other organisations comes from their own pages, on the day shown. Check
              them before you buy; they change.
            </p>
            <ul className="pg-src">
              {article.sources.map((s) => (
                <li key={s.url}>
                  <a href={s.url} rel="noopener">{s.label}</a>, read {s.read}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="faq-title" className="pg-sec">
          <h2 id="faq-title" className="pg-h2">Questions</h2>
          <div className="pg-faq">
            {article.faq.map(({ q, a }) => (
              <details key={q}>
                <summary>
                  {q}
                  <ChevronDown aria-hidden />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        <nav aria-label="Related pages" className="pg-sec">
          <h2 className="pg-eyebrow">Also</h2>
          <ul className="pg-rel">
            {article.related.map((r) => (
              <li key={r.href}>
                {r.href === '/pricing' ? <a href={r.href}>{r.label}</a> : <Link href={r.href}>{r.label}</Link>}
              </li>
            ))}
          </ul>
        </nav>

        <section className="pg-sec" aria-labelledby="band-title">
          <div className="pg-band">
            <div>
              <h2 id="band-title">Make your first audiobook</h2>
              <p>Add a DRM-free book and start. The free plan covers about two novels a month.</p>
            </div>
            <Link href="/signin" className="lp-btn ink">Get started</Link>
          </div>
        </section>
      </main>
    </PageShell>
  )
}

/** The table is a real <table>, so a crawler and a screen reader read it as rows and columns. */
function ComparisonTableView({ table }: { table: ComparisonTable }) {
  return (
    <section aria-labelledby="table-title" className="pg-sec">
      <h2 id="table-title" className="pg-h2">Side by side</h2>
      <p className="pg-note">
        What {table.theirs} says on its own pages, read {table.asOf}. Prices and features change; check its site before you decide.
      </p>
      <div className="pg-table-wrap">
        <table className="pg-table">
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">Feature</span></th>
              <th scope="col">Elsewhere</th>
              <th scope="col">{table.theirs}</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{row.ours}</td>
                <td>{row.theirs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pg-note">
        Sources:{' '}
        {table.sources.map((s, i) => (
          <span key={s.url}>
            {i > 0 ? ', ' : null}
            <a href={s.url} rel="noopener">{s.label}</a>
          </span>
        ))}
        .
      </p>
    </section>
  )
}
