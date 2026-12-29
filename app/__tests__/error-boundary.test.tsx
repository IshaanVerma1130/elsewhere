import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('@/lib/log/client', () => ({ clientLog: vi.fn(), flushClientLogs: vi.fn() }))

import { clientLog } from '@/lib/log/client'
import ErrorBoundary from '../error'
import GlobalErrorBoundary from '../global-error'

describe('app/error.tsx', () => {
  beforeEach(() => {
    vi.mocked(clientLog).mockClear()
  })

  it('reports the error via clientLog as app.react.error', () => {
    const error = Object.assign(new Error('boom'), { digest: 'abc123' })
    render(<ErrorBoundary error={error} reset={() => {}} />)
    expect(clientLog).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'error', event: 'app.react.error' }),
    )
  })

  it('reloads once when a deploy has made this tab\u2019s Server Action unknown, and not again within the minute', () => {
    // Regression: a tab left open across a deploy answered sign-in/sign-out
    // with "This page didn\u2019t load"; Try again re-rendered the stale page.
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    sessionStorage.clear()
    const error = Object.assign(new Error('Server Action "00ab" was not found'), { name: 'UnrecognizedActionError' })

    render(<ErrorBoundary error={error} reset={() => {}} />)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull()

    // Still failing after the reload: show the page rather than loop.
    render(<ErrorBoundary error={error} reset={() => {}} />)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('renders a recovery affordance that calls reset()', () => {
    const error = new Error('boom')
    const reset = vi.fn()
    render(<ErrorBoundary error={error} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(reset).toHaveBeenCalledTimes(1)
  })
})

describe('app/global-error.tsx', () => {
  beforeEach(() => {
    vi.mocked(clientLog).mockClear()
  })

  it('reports the error via clientLog as app.react.error', () => {
    const error = new Error('root layout exploded')
    render(<GlobalErrorBoundary error={error} reset={() => {}} />)
    expect(clientLog).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'error', event: 'app.react.error' }),
    )
  })

  it('renders a recovery affordance that calls reset()', () => {
    const error = new Error('root layout exploded')
    const reset = vi.fn()
    render(<GlobalErrorBoundary error={error} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
