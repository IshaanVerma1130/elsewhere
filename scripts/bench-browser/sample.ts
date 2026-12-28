/**
 * Narrates the public sample in Supertonic: the plan from
 * scripts/build-supertonic-sample.mts, one passage at a time, through the
 * app's own SupertonicTtsProvider, encodeMp3, mp3DurationMs and
 * toStoredTimings (the browser runner's path, as build-piper-sample.mts uses).
 * Each file is POSTed to serve.mjs, which writes it under BENCH_OUT:
 * audio/<n>.mp3, timings/<chunkId>.json, and sample.json last.
 *
 * Word timings here are estimated from the audio (supertonic-timings.ts),
 * not measured as Piper's are, so the read-along's underline is an estimate.
 */
import { encodeMp3, mp3DurationMs } from '../../lib/audio/mp3'
import { SupertonicTtsProvider } from '../../lib/adapters/tts/supertonic'
import { toStoredTimings } from '../../lib/read-along/word-timing'
import type { TextEdit } from '../../lib/adapters/normalizer/edits'
import type { ReaderBlock, ReaderChapter, ReaderChunk } from '../../components/reader/ReaderPane'
import type { ManifestEntry } from '../../lib/player/manifest'

type Plan = {
  title: string
  author: string | null
  attribution: string
  voiceId: string
  chapters: ReaderChapter[]
  chunks: ReaderChunk[]
  blocks: Record<string, ReaderBlock[]>
  pieces: {
    chunkId: string
    chapterId: string
    index: number
    spoken: string
    edits: TextEdit[]
    sentenceOffsets: NonNullable<ReaderChunk['sentenceOffsets']>
  }[]
}

const log = (s: string) => {
  document.getElementById('log')!.textContent += s + '\n'
  console.log(s)
}

async function save(name: string, body: Blob): Promise<void> {
  const res = await fetch(`/__save/${name}`, { method: 'POST', body })
  if (!res.ok) throw new Error(`save ${name}: ${res.status}`)
}

const json = (value: unknown) => new Blob([JSON.stringify(value)], { type: 'application/json' })

const plan = (await (await fetch('/bench/sample-plan.json')).json()) as Plan
const provider = new SupertonicTtsProvider()
try {
  await provider.load((f) => log(`model ${(f * 100).toFixed(0)}%`))
  const entries: ManifestEntry[] = []
  for (const p of plan.pieces) {
    const t0 = performance.now()
    const { pcm, sampleRate, timings: words } = await provider.synthesize(p.spoken, plan.voiceId)
    const mp3 = encodeMp3(pcm, sampleRate)
    const ms = mp3DurationMs(mp3)
    if (ms === null) throw new Error(`${p.chunkId}: encoder output did not parse as MP3 frames`)
    const timings = toStoredTimings(words, p.edits, sampleRate)
    if (!timings || timings.length === 0) throw new Error(`${p.chunkId}: no word timings`)

    await save(`audio/${p.index}.mp3`, new Blob([new Uint8Array(mp3)], { type: 'audio/mpeg' }))
    await save(`timings/${p.chunkId}.json`, json({ timings }))
    entries.push({
      chunkId: p.chunkId, chunkIndex: p.index, chapterId: p.chapterId,
      storageKey: `/sample/audio/${p.index}.mp3`,
      renditionId: `supertonic-${p.index}`,
      durationMs: ms,
      status: 'ready',
      // As build-piper-sample.mts: the spoken text's length, not the raw text's.
      textLength: p.spoken.length,
      sentenceOffsets: p.sentenceOffsets,
      hasTimings: true,
    })
    log(`${p.chunkId} ${(mp3.length / 1024).toFixed(0)} KB ${(ms / 1000).toFixed(1)} s ${timings.length} words, ${((performance.now() - t0) / 1000).toFixed(1)} s to make`)
  }
  await save('sample.json', json({
    title: plan.title, author: plan.author, attribution: plan.attribution, voiceId: plan.voiceId,
    chapters: plan.chapters, chunks: plan.chunks, entries, blocks: plan.blocks,
  }))
  log('DONE')
} catch (e) {
  log(`ERROR ${(e as Error).stack ?? e}`)
}
provider.dispose()
