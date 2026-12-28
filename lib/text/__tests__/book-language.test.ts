import { describe, expect, it } from 'vitest'
import { detectBookLanguage } from '../book-language'

const german = 'Es war einmal ein kleines Mädchen, das lebte mit seiner Mutter in einem Haus am Rande des großen Waldes, und jeden Morgen ging es hinaus, um Beeren zu sammeln. '.repeat(6)
const english = 'Once upon a time there was a little girl who lived with her mother in a house at the edge of the great forest, and every morning she went out to gather berries. '.repeat(6)

describe('detectBookLanguage', () => {
  it('reads the language from the text, and says nothing when there is too little to go on', () => {
    expect(detectBookLanguage([english, english])).toBe('en')
    expect(detectBookLanguage([german, german])).toBe('de')
    expect(detectBookLanguage(['ok'])).toBeNull()
  })
})
