import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { VoiceSelector } from '../VoiceSelector'
import { voicesForBook } from '@/lib/adapters/tts/engines'

describe('VoiceSelector grouping', () => {
  it('groups the voices by accent and speaker, each showing only its own tone', () => {
    render(<VoiceSelector voices={voicesForBook(null)} value="en_US-ljspeech-medium" onChange={vi.fn()} providerId="kokoro" />)
    fireEvent.click(screen.getByLabelText('Voice'))
    const american = screen.getByRole('group', { name: 'American female' })
    // Under "American female" the hint drops the words the heading says.
    expect(within(american).getByRole('option', { name: /Linda/ }).textContent).toMatch(/expressive, mid-age/)
    expect(screen.getByRole('group', { name: 'British female' })).toBeDefined()
    expect(screen.queryByRole('group', { name: /Premium/ })).toBeNull()
  })

  it('lists a book’s Kokoro voice apart, as listen only', () => {
    // Kokoro is not offered, but a book already narrated in it keeps it so
    // its audio plays; it must not read as one more Piper narrator.
    render(<VoiceSelector voices={voicesForBook('af_heart')} value="af_heart" onChange={vi.fn()} providerId="kokoro" />)
    fireEvent.click(screen.getByLabelText('Voice'))
    const premium = screen.getByRole('group', { name: 'Premium · listen only' })
    expect(within(premium).getByRole('option', { name: /Heart/ })).toBeDefined()
  })
})
