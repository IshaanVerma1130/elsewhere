import { describe, it, expect } from 'vitest'
import { speakWebAddresses, RulesNormalizer } from '../rules'

describe('speakWebAddresses', () => {
  it('says the dot in a bare host', () => {
    // The reported case, and the reason it slipped through: no scheme and
    // no www, so nothing marked it as an address, and the full stop was
    // swallowed by the voice - "stockcharts com".
    expect(speakWebAddresses('Chart by Stockcharts.com')).toBe('Chart by Stockcharts dot com')
  })

  it('drops the scheme, the www and the path', () => {
    // Spelling a path aloud is not information anyone can hold.
    expect(speakWebAddresses('See https://www.example.com/a/b?c=d for details.')).toBe(
      'See example dot com for details.',
    )
    expect(speakWebAddresses('http://Stockcharts.com')).toBe('Stockcharts dot com')
  })

  it('says every label of a multi-part host', () => {
    expect(speakWebAddresses('Visit example.co.uk today')).toBe('Visit example dot co dot uk today')
  })

  it('leaves the sentence its own full stop', () => {
    expect(speakWebAddresses('Go to example.com.')).toBe('Go to example dot com.')
  })

  it('does not hear an address in an ordinary sentence', () => {
    // The whole reason the domain list is a list. Without it, any full stop
    // not followed by a space reads as a host.
    expect(speakWebAddresses('That was fine.The next morning was not.')).toBe(
      'That was fine.The next morning was not.',
    )
    expect(speakWebAddresses('He worked at Acme Inc.and left.')).toBe('He worked at Acme Inc.and left.')
    expect(speakWebAddresses('Chapter 3.2 covers it.')).toBe('Chapter 3.2 covers it.')
  })

  it('leaves text with no full stop between characters untouched', () => {
    expect(speakWebAddresses('Nothing to do here')).toBe('Nothing to do here')
  })

  it('runs before the rules that would mangle a host', () => {
    // Numbers and abbreviations both rewrite full stops and digits, and a
    // host is neither. Order is what keeps them off it.
    const out = new RulesNormalizer().normalize('Charts by Stockcharts.com')
    return out.then((r) => expect(r.text).toBe('Charts by Stockcharts dot com'))
  })
})
