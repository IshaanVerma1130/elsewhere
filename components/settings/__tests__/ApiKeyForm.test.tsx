import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ApiKeyForm } from '../ApiKeyForm'

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ hasKey: true, masked: '••••9999' }),
    })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ApiKeyForm', () => {
  it('shows the masked key when one is stored', () => {
    render(<ApiKeyForm initial={{ hasKey: true, masked: '••••1234' }} />)
    expect(screen.getByText('••••1234')).toBeDefined()
  })

  it('invites a key when none is stored', () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    expect(screen.getByText(/no key saved/i)).toBeDefined()
  })

  it('masks the input field so the key is not shoulder-surfable', () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    const input = screen.getByLabelText(/gemini api key/i) as HTMLInputElement
    expect(input.type).toBe('password')
  })

  it('PUTs the entered key and shows the returned mask', async () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    fireEvent.change(screen.getByLabelText(/gemini api key/i), {
      target: { value: 'AIzaSyExample9999' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(screen.getByText('••••9999')).toBeDefined())
    const [url, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('/api/settings')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body).key).toBe('AIzaSyExample9999')
  })

  it('clears the field after saving so the key is not left on screen', async () => {
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    const input = screen.getByLabelText(/gemini api key/i) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'AIzaSyExample9999' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(input.value).toBe(''))
  })

  it('sends null when removing the key', async () => {
    render(<ApiKeyForm initial={{ hasKey: true, masked: '••••1234' }} />)
    fireEvent.click(screen.getByRole('button', { name: /remove/i }))
    await waitFor(() =>
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1),
    )
    const [, init] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(JSON.parse(init.body).key).toBeNull()
  })

  it('surfaces a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => ({ error: 'nope' }) })),
    )
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    fireEvent.change(screen.getByLabelText(/gemini api key/i), {
      target: { value: 'x' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(screen.getByText('nope')).toBeDefined())
  })

  it('disables the controls while saving so a double-click cannot fire two PUTs', async () => {
    let resolveFetch: (value: { ok: boolean; json: () => Promise<unknown> }) => void = () => {}
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    const input = screen.getByLabelText(/gemini api key/i) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'AIzaSyExample9999' } })
    const saveButton = screen.getByRole('button', { name: /save/i })
    fireEvent.click(saveButton)

    await waitFor(() => expect(saveButton).toBeDisabled())
    expect(input).toBeDisabled()

    // A second click while the first save is still in flight must not fire
    // another request.
    fireEvent.click(saveButton)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Resolve the in-flight request and confirm busy-driven disabling lifts
    // (the Save button may still be disabled for the unrelated reason that
    // the input was cleared back to empty on success).
    resolveFetch({ ok: true, json: async () => ({ hasKey: true, masked: '••••9999' }) })
    await waitFor(() => expect(input).not.toBeDisabled())
  })

  it('preserves the typed key after a failed save so the user does not have to retype it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => ({ error: 'nope' }) })),
    )
    render(<ApiKeyForm initial={{ hasKey: false, masked: null }} />)
    const input = screen.getByLabelText(/gemini api key/i) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'AIzaSyExample9999' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(screen.getByText('nope')).toBeDefined())
    expect(input.value).toBe('AIzaSyExample9999')
  })
})
