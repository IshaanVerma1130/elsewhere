import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { BrandMark } from '../BrandMark'
import { Wordmark } from '../Wordmark'
import { BRAND } from '@/lib/brand'

describe('BrandMark', () => {
  it('renders accessible svg with role and label', () => {
    const { container, getByRole } = render(<BrandMark />)
    const svg = getByRole('img', { name: `${BRAND.name} emblem` })
    expect(svg).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 512 512')
  })

  it('renders custom accessible label when provided', () => {
    const { getByRole } = render(<BrandMark label="Custom Label" />)
    expect(getByRole('img', { name: 'Custom Label' })).toBeInTheDocument()
  })

  it('renders framed bookbinder double-rules when framed is true', () => {
    const { container } = render(<BrandMark framed />)
    const rects = container.querySelectorAll('rect')
    expect(rects.length).toBeGreaterThan(1)
  })
})

describe('Wordmark', () => {
  it('renders the brand name with no ribbon by default', () => {
    const { getByText, container } = render(<Wordmark />)
    expect(getByText(BRAND.name)).toBeInTheDocument()
    expect(container.querySelector('.ribbon')).toBeNull()
  })

  it('renders with mark when withMark is true', () => {
    const { getByText, getByRole } = render(<Wordmark withMark />)
    expect(getByText(BRAND.name)).toBeInTheDocument()
    expect(getByRole('img', { name: `${BRAND.name} emblem` })).toBeInTheDocument()
  })

  it('renders mark only when markOnly is true', () => {
    const { queryByText, getByRole } = render(<Wordmark markOnly />)
    expect(queryByText(BRAND.name)).not.toBeInTheDocument()
    expect(getByRole('img', { name: `${BRAND.name} emblem` })).toBeInTheDocument()
  })
})
