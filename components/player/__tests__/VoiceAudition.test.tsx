import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { VoiceAudition } from '../VoiceAudition'

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('hearing a voice before committing to it', () => {
  it('offers the voice when its clip exists', async () => {
    fetchMock.mockResolvedValue({ ok: true })
    render(<VoiceAudition providerId="kokoro" voiceId="af_heart" voiceName="Heart" />)
    expect(await screen.findByRole('button', { name: 'Preview Heart' })).toBeDefined()
  })

  it('offers nothing when there is no clip', async () => {
    // Every Gemini voice, and any deployment that has not made the clips.
    // A button that plays silence is worse than no button.
    fetchMock.mockResolvedValue({ ok: false, status: 404 })
    render(<VoiceAudition providerId="gemini" voiceId="Kore" voiceName="Kore" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // Waiting for the call alone would pass the instant the component
    // mounts, before the HEAD response is ever read - the initial
    // `available=false` renders no button regardless of what the response
    // says. Flush the promise's `.then` (and the resulting re-render)
    // before asserting, so this actually exercises the 404 path.
    await act(async () => {})
    expect(screen.queryByRole('button', { name: /preview/i })).toBeNull()
  })
})
