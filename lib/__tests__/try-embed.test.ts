import { describe, it, expect } from 'vitest'
import { parseTryEmbed } from '../try-embed'

describe('parseTryEmbed', () => {
  it('drops values it does not know, and applies nothing without embed=1', () => {
    // The query lands in the reader-view store and on <html data-theme>: a
    // ground no token block answers to would paint the frame unstyled.
    expect(parseTryEmbed({ embed: '1', view: 'spread', theme: 'sepia', autoplay: 'loud' })).toEqual({
      embed: true,
      view: null,
      theme: null,
      autoplay: false,
    })
    expect(parseTryEmbed({ embed: '1', view: 'pages', theme: 'warm', autoplay: 'muted' })).toEqual({
      embed: true,
      view: 'pages',
      theme: 'warm',
      autoplay: 'muted',
    })
    // Plain /try, the page people share, is untouched by the other params.
    expect(parseTryEmbed({ view: 'pages', theme: 'warm', autoplay: 'muted' })).toEqual({
      embed: false,
      view: null,
      theme: null,
      autoplay: false,
    })
  })
})
