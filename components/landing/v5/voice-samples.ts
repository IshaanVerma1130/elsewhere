/*
 * Three voices the home page lets a visitor hear: Freya, Marta and Theo, from
 * the ten Supertonic voices (public/voices/supertonic). The clips are the ones
 * the Audio Studio plays for the same voices, so what a visitor hears is what
 * the product sounds like. They are plain MP3s, so they play on any device,
 * though generating in these voices needs WebGPU on a computer. Supertonic
 * gives no accent, so the tag says the gender and where the pitch sits
 * (measured from the clips; see supertonic-voices.ts).
 */
export const VOICES = [
  { id: 'freya', name: 'Freya', accent: 'femaleHigh', src: '/voices/supertonic/supertonic-f2.mp3' },
  { id: 'marta', name: 'Marta', accent: 'femaleLow', src: '/voices/supertonic/supertonic-f5.mp3' },
  { id: 'theo', name: 'Theo', accent: 'maleMid', src: '/voices/supertonic/supertonic-m4.mp3' },
] as const

export type Voice = (typeof VOICES)[number]
