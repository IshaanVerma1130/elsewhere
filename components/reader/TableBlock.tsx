import type { TableData } from '@/lib/db/schema'

/**
 * A table from the book, drawn as a table: rules between rows, header cells
 * set apart, and sideways scrolling rather than squeezing when it is wider
 * than the column (a cramped number column wraps into nonsense).
 *
 * Plain text in every cell: the extractor keeps a table's words and shape,
 * not the formatting inside a cell. Never narrated (lib/text/prepare.ts):
 * a grid read aloud row by row is noise.
 */
export function TableBlock({ table }: { table: TableData }) {
  // The leading run of header-only rows is the table's head.
  const headCount = table.rows.findIndex((r) => !r.cells.every((c) => c.header))
  const head = headCount === -1 ? table.rows : table.rows.slice(0, headCount)
  const body = headCount === -1 ? [] : table.rows.slice(headCount)
  const cell = (c: TableData['rows'][number]['cells'][number], i: number, inHead: boolean) => {
    const Tag = inHead || c.header ? 'th' : 'td'
    return (
      <Tag
        key={i}
        colSpan={c.colspan}
        scope={inHead ? 'col' : c.header ? 'row' : undefined}
        className={`border-b border-rule px-3 py-2 text-left align-top ${
          Tag === 'th' ? 'font-text text-[0.8125rem] font-semibold text-ink' : 'text-ink'
        }`}
      >
        {c.text}
      </Tag>
    )
  }
  return (
    <div className="my-6 overflow-x-auto rounded-control border border-rule">
      <table className="w-full border-collapse text-[0.9375rem] leading-snug [font-family:var(--reading-face,var(--font-literata))]">
        {table.caption ? (
          <caption className="caption-top px-3 pb-2 pt-3 text-left font-text text-sm text-ink-soft">{table.caption}</caption>
        ) : null}
        {head.length > 0 ? (
          <thead className="bg-ground-sunk">
            {head.map((r, ri) => (
              <tr key={ri}>{r.cells.map((c, i) => cell(c, i, true))}</tr>
            ))}
          </thead>
        ) : null}
        <tbody>
          {body.map((r, ri) => (
            <tr key={ri} className="last:[&>*]:border-b-0">
              {r.cells.map((c, i) => cell(c, i, false))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
