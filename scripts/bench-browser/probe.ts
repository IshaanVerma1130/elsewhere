/**
 * Measures what Supertonic does with breaks on its own: for each probe text,
 * the audio's leading and trailing silence and every internal silence of
 * 60 ms or more (threshold: 40 dB under the clip's own peak, 10 ms frames).
 * Goes through the app's SupertonicTtsProvider engine, so the text front end
 * is the real one. Posts probe.json to serve.mjs.
 */
import { SupertonicTtsProvider } from '../../lib/adapters/tts/supertonic'
import { SUPERTONIC_SPEED, SUPERTONIC_STEPS } from '../../lib/adapters/tts/supertonic-voices'

const log = (s: string) => {
  document.getElementById('log')!.textContent += s + '\n'
  console.log(s)
}

type Gap = { atMs: number; ms: number }
function envelope(audio: Float32Array, sr: number) {
  const frame = Math.round(sr * 0.01)
  const n = Math.floor(audio.length / frame)
  const rms: number[] = []
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let j = 0; j < frame; j++) s += audio[i * frame + j] ** 2
    rms.push(Math.sqrt(s / frame))
  }
  const peak = Math.max(...rms)
  const thr = peak * 0.01
  const quiet = rms.map((r) => r < thr)
  let lead = 0
  while (lead < n && quiet[lead]) lead++
  let trail = 0
  while (trail < n && quiet[n - 1 - trail]) trail++
  const gaps: Gap[] = []
  let i = lead
  while (i < n - trail) {
    if (!quiet[i]) { i++; continue }
    let j = i
    while (j < n - trail && quiet[j]) j++
    if ((j - i) * 10 >= 60) gaps.push({ atMs: i * 10, ms: (j - i) * 10 })
    i = j
  }
  return { totalMs: Math.round((n * frame * 1000) / sr), leadMs: lead * 10, trailMs: trail * 10, gaps }
}

const S1 = 'The house stood at the end of the lane.'
const S2 = 'Nobody had lived there for years.'
const S3 = 'The windows were dark.'
const CASES: Record<string, string> = {
  sentence_period: S1,
  sentence_no_punct: 'The house stood at the end of the lane',
  heading_no_punct: 'Chapter One',
  heading_colon: 'Chapter One:',
  comma: 'The house stood at the end of the lane, and nobody had lived there for years.',
  nocomma: 'The house stood at the end of the lane and nobody had lived there for years.',
  semicolon: 'The house stood at the end of the lane; nobody had lived there for years.',
  colon: 'The house stood at the end of the lane: nobody had lived there for years.',
  dash: 'The house stood at the end of the lane - nobody had lived there for years.',
  doubledash: 'The house stood at the end of the lane--nobody had lived there for years.',
  ellipsis: 'The house stood at the end of the lane... nobody had lived there for years.',
  ellipsis_char: 'The house stood at the end of the lane… nobody had lived there for years.',
  three_sentences_one_call: `${S1} ${S2} ${S3}`,
  paragraph_break_one_call: `${S1} ${S2}\n\n${S3}`,
  newline_one_call: `${S1}\n${S2}`,
  s1_alone: S1,
  s2_alone: S2,
  s3_alone: S3,
  tag_breath: 'The house stood at the end of the lane. <breath> Nobody had lived there for years.',
  tag_sigh: 'The house stood at the end of the lane. <sigh> Nobody had lived there for years.',
  tag_laugh: 'The house stood at the end of the lane. <laugh> Nobody had lived there for years.',
  tag_pause: 'The house stood at the end of the lane. <pause> Nobody had lived there for years.',
  tag_pause_slash: 'The house stood at the end of the lane. <pause/> Nobody had lived there for years.',
  tag_none_control: 'The house stood at the end of the lane. Nobody had lived there for years.',
  tag_breath_midsentence: 'The house stood <breath> at the end of the lane and nobody had lived there for years.',
}

const provider = new SupertonicTtsProvider()
const out: Record<string, unknown> = {}
try {
  const engine = await provider.load((f) => log(`model ${(f * 100).toFixed(0)}%`))
  for (const voice of ['supertonic-m1', 'supertonic-f1']) {
    for (const [name, text] of Object.entries(CASES)) {
      const { audio, sampleRate } = await engine.speak(text, voice, SUPERTONIC_STEPS, SUPERTONIC_SPEED)
      const e = envelope(audio, sampleRate)
      out[`${voice}/${name}`] = e
      log(`${voice} ${name}: total ${e.totalMs} lead ${e.leadMs} trail ${e.trailMs} gaps ${JSON.stringify(e.gaps)}`)
      if (voice === 'supertonic-m1' && name.startsWith('tag_')) {
        const w = new Int16Array(audio.length)
        for (let i = 0; i < audio.length; i++) w[i] = Math.max(-1, Math.min(1, audio[i])) * 32767
        await fetch(`/__save/${name}.pcm16-${sampleRate}`, { method: 'POST', body: new Blob([w.buffer]) })
      }
    }
  }
  await fetch('/__save/probe.json', { method: 'POST', body: JSON.stringify(out, null, 1) })
  log('DONE')
} catch (e) {
  log(`ERROR ${(e as Error).stack ?? e}`)
}
provider.dispose()
