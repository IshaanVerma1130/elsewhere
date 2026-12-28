import { describe, expect, it } from 'vitest'
import { notesPdfModel } from '../notes-pdf'
import type { MarkRow } from '@/lib/reader/marks-index'

const row = (over: Partial<MarkRow>): MarkRow => ({
  id: 'm',
  chunkIndex: 0,
  start: 0,
  chapterTitle: '23. MOVING AVERAGE CONVERGENCE-DIVERGENCE: MACD LINES AND MACD HISTOGRAM',
  text: 'Crossovers of the MACD lines should be noted, but they are not as important as divergences between MACD-Histogram and prices, which show when bulls dominate the market',
  note: null,
  colour: 'yellow',
  style: 'highlight',
  ...over,
})

describe('notesPdfModel', () => {
  // The owner's format is the contract: Chapter, then the whole passage on
  // its own colour, then Note - and no Note line at all when there is none.
  it('gives each mark its chapter, full text and light-theme colour, and omits an empty note', () => {
    const model = notesPdfModel(
      [
        row({ id: 'a', note: 'see later' }),
        row({ id: 'b', note: '   ', colour: 'blue', style: 'underline' }),
      ],
      { title: 'Technical Analysis', author: null },
      new Date('2026-10-07T12:00:00Z'),
    )

    expect(model.entries[0]).toMatchObject({
      chapter: '23. MOVING AVERAGE CONVERGENCE-DIVERGENCE: MACD LINES AND MACD HISTOGRAM',
      label: 'Highlight',
      text: row({}).text,
      wash: '#f7e6a8',
      underline: null,
      note: 'see later',
    })
    expect(model.entries[1]).toMatchObject({ label: 'Underline', wash: null, underline: '#2f6fb5', note: null })
    expect(model.count).toBe('2 marks')
  })
})
