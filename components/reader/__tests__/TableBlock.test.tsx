import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { TableBlock } from '../TableBlock'

describe('TableBlock', () => {
  it('draws the header rows as the table head and the rest as its body', () => {
    const { container } = render(
      <TableBlock
        table={{ caption: 'Fees', rows: [{ cells: [{ text: 'Broker', header: true }, { text: 'Fee', header: true }] }, { cells: [{ text: 'IB' }, { text: '$1' }] }] }}
      />,
    )
    expect([...container.querySelectorAll('thead th')].map((c) => c.textContent)).toEqual(['Broker', 'Fee'])
    expect([...container.querySelectorAll('tbody td')].map((c) => c.textContent)).toEqual(['IB', '$1'])
    expect(container.querySelector('caption')?.textContent).toBe('Fees')
  })
})
