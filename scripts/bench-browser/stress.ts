/**
 * Long run of the app's own SupertonicTtsProvider on WebGPU, to see what
 * Kokoro's WebGPU path did wrong: memory that only grows, a page that stops
 * answering, a run that slows down. Chunks vary in length (so the model sees
 * many different shapes, which is what grew Kokoro's buffer pool) and are cut
 * at sentence ends like the app's. Measures, per chunk, wall time and audio
 * length, and on the main thread the longest gap between animation frames.
 * An outside sampler (ps, top, memory_pressure) watches the machine.
 */
import { SupertonicTtsProvider } from '../../lib/adapters/tts/supertonic'

const params = new URLSearchParams(location.search)
const MINUTES = Number(params.get('minutes') ?? 5)
// Every N chunks, end the worker and start another (model from the cache), as Kokoro's loader once did for WebGPU.
const RECYCLE = Number(params.get('recycle') ?? 0)
const log = (s: string) => {
  document.getElementById('log')!.textContent += s + '\n'
  console.log(s)
}

const BASE = [
  'This morning, I took a walk in the park, and the sound of the birds and the breeze was so pleasant that I stopped for a long time just to listen.',
  'The road wound down through the valley, past the mill and the dark line of firs, and by the time we reached the village the lamps were already lit.',
  'Nobody spoke at supper. The old woman kept her eyes on the fire, and the clock on the mantel ticked on as though nothing in the house had changed.',
  'When morning came, the fog had lifted from the river, and for the first time in many days he could see the far bank clearly.',
  'One dollar and eighty-seven cents. That was all. And sixty cents of it was in pennies.',
  'The Count’s eyes gleamed, and he said: “Listen to them--the children of the night. What music they make!”',
  'She thought about it for a while, then shook her head, and went back to the window, where the snow had begun to fall again.',
  'Is it true, he asked, that the ships will not sail before the spring? Nobody could tell him; nobody in the harbour knew.',
]
// A small seeded generator so a rerun sees the same chunk lengths.
let seed = 12345
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const chunk = () => {
  const target = 200 + Math.floor(rnd() * 1300)
  let text = ''
  while (text.length < target) text += (text ? ' ' : '') + BASE[Math.floor(rnd() * BASE.length)]
  return text
}

type Row = { i: number; recycled?: number; ms: number; audioS: number; chars: number; atS: number; heapMb: number | null }
const rows: Row[] = []
let maxGap = 0
let jank100 = 0
let jank250 = 0
let last = performance.now()
const tick = (t: number) => {
  const gap = t - last
  last = t
  if (gap > maxGap) maxGap = gap
  if (gap > 100) jank100 += 1
  if (gap > 250) jank250 += 1
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

const provider = new SupertonicTtsProvider()
const t0 = performance.now()
try {
  await provider.load((f) => log(`model ${(f * 100).toFixed(0)}%`))
  log(`loaded ${((performance.now() - t0) / 1000).toFixed(1)}s`)
  const start = performance.now()
  let audioTotal = 0
  for (let i = 0; performance.now() - start < MINUTES * 60_000; i++) {
    let recycled: number | undefined
    if (RECYCLE > 0 && i > 0 && i % RECYCLE === 0) {
      const r0 = performance.now()
      provider.dispose()
      await provider.load()
      recycled = performance.now() - r0
      log(`recycled worker in ${(recycled / 1000).toFixed(2)}s`)
    }
    const text = chunk()
    const t = performance.now()
    const { pcm, sampleRate } = await provider.synthesize(text, 'supertonic-m1')
    const ms = performance.now() - t
    const audioS = pcm.length / sampleRate
    audioTotal += audioS
    const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
    rows.push({ i, recycled, ms, audioS, chars: text.length, atS: (performance.now() - start) / 1000, heapMb: heap ? heap / 1048576 : null })
    if (i % 10 === 0) log(`chunk ${i}  ${(ms / 1000).toFixed(2)}s for ${audioS.toFixed(1)}s audio  total ${(audioTotal / 60).toFixed(1)} min  maxFrameGap ${maxGap.toFixed(0)}ms`)
  }
  log('DONE')
} catch (e) {
  log(`ERROR ${(e as Error).stack ?? e}`)
}
const summary = { minutes: MINUTES, chunks: rows.length, maxFrameGapMs: maxGap, framesOver100ms: jank100, framesOver250ms: jank250, rows }
await fetch('/__save/stress.json', { method: 'POST', body: JSON.stringify(summary) })
log('saved')
provider.dispose()
