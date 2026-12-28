/**
 * Writes the Supertonic audition clips: the same sentence as the Piper clips
 * (scripts/make-piper-voice-samples.mts), one per voice, through the app's
 * own SupertonicTtsProvider and MP3 encoder, posted to serve.mjs, which
 * writes them where BENCH_OUT points (public/voices/supertonic/).
 */
import { encodeMp3 } from '../../lib/audio/mp3'
import { SupertonicTtsProvider } from '../../lib/adapters/tts/supertonic'
import { SUPERTONIC_VOICES } from '../../lib/adapters/tts/supertonic-voices'

const SENTENCE =
  'The Count’s eyes gleamed, and he said: “Listen to them--the children of the night. What music they make!”'
const log = (s: string) => {
  document.getElementById('log')!.textContent += s + '\n'
  console.log(s)
}

const provider = new SupertonicTtsProvider()
try {
  await provider.load((f) => log(`model ${(f * 100).toFixed(0)}%`))
  for (const v of SUPERTONIC_VOICES) {
    const t0 = performance.now()
    const { pcm, sampleRate } = await provider.synthesize(SENTENCE, v.id)
    const mp3 = encodeMp3(pcm, sampleRate)
    const res = await fetch(`/__save/${v.id}.mp3`, { method: 'POST', body: new Blob([new Uint8Array(mp3)]) })
    log(`${v.id} ${(pcm.length / sampleRate).toFixed(1)}s audio in ${((performance.now() - t0) / 1000).toFixed(2)}s, ${(mp3.length / 1024).toFixed(0)} KB, save ${res.status}`)
  }
  log('DONE')
} catch (e) {
  log(`ERROR ${(e as Error).stack ?? e}`)
}
provider.dispose()
