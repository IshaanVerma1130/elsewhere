import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { Tour } from '../Tour'
import { forgetToursHere } from '@/lib/tour/seen'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  forgetToursHere()
})

/** An anchor laid out on the page (jsdom lays nothing out, so say so), or one that is not. */
function anchor(name: string, laidOut = true) {
  const el = document.createElement('button')
  el.dataset.tour = name
  el.getClientRects = () => (laidOut ? [{}] : []) as unknown as DOMRectList
  el.scrollIntoView = () => {}
  document.body.append(el)
}

describe('Tour', () => {
  it('leaves out steps whose control is not on the page, and Skip records the tour as seen', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    // The library tour has four stops; on a phone, Settings and the
    // page-colour button are in the menu, not on the page.
    anchor('add-book')
    anchor('free-books')
    render(<Tour name="library" pending />)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('1 of 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/settings/tour', expect.objectContaining({ method: 'POST', body: JSON.stringify({ tour: 'library' }) }))
  })

  // The reader's menu has two homes - the desktop bar and the phone's round
  // button - and only one is laid out at a time. The tour must point at the
  // one the reader can see, not drop the stop because the first was hidden.
  it('points at whichever copy of a control is on screen', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    anchor('reading')
    anchor('menu', false) // the desktop bar, display:none on a phone
    anchor('menu') // the phone's menu button
    render(<Tour name="reader" pending />)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })

  // Regression: Back to the Library after finishing its tour played it
  // again. Back restores the page from Next's client cache, rendered when
  // the server still said `pending`, so the tab has to remember.
  it('does not start again in this tab once finished, whatever a cached page says', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    anchor('add-book')
    const first = render(<Tour name="library" pending />)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    // Only one stop is on screen, so the card offers Done rather than Skip.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    first.unmount()

    render(<Tour name="library" pending />)
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('Tour into the panels', () => {
  // The Aa panel's tour used to wait for the reader to find the panel; the
  // reader's tour now opens it - on Done only, since Skip means no more tour.
  it('opens the next panel when finished, not when skipped', async () => {
    const { useReaderChrome } = await import('@/stores/readerChromeStore')
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    anchor('reading')
    const run = async (end: (dialog: HTMLElement) => void) => {
      const view = render(<Tour name="reader" pending then={['themes']} />)
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
      end(screen.getByRole('dialog'))
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
      view.unmount()
      forgetToursHere()
    }

    await run((d) => fireEvent.keyDown(d, { key: 'Escape' }))
    expect(useReaderChrome.getState().panel).toBeNull()

    // With more to come, the last stop says Next, not Done.
    await run(() => fireEvent.click(screen.getByRole('button', { name: 'Next' })))
    expect(useReaderChrome.getState().panel).toBe('settings')
  })
})
