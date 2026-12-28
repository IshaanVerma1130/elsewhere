import { describe, expect, it } from 'vitest'
import { phonemesToIds } from '../piper-phonemize'

describe('phonemesToIds', () => {
  // Voices made with Piper 1.5 (Joe, Mike, Thorsten, ...) hold "aɪ" as ONE
  // symbol in their id map and list the pair in `vowel_clusters`. Spoken as
  // the two letters the model got tokens it was not trained on for every
  // diphthong: "time" and "now" came out slightly wrong.
  it('joins a listed vowel cluster into the one symbol the voice was trained on', () => {
    const idMap = { '^': [1], _: [0], $: [2], t: [10], a: [11], ɪ: [12], m: [13], aɪ: [20] }
    const { ids } = phonemesToIds('taɪm', idMap, [['a', 'ɪ']])
    expect(ids).toEqual([1, 0, 10, 0, 20, 0, 13, 0, 2])
    expect(phonemesToIds('taɪm', idMap).ids).toContain(11)
  })
})
