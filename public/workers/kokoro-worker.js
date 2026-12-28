// Kokoro inference, off the main thread.
//
// Why this file is plain JavaScript in public/ rather than TypeScript compiled
// by webpack: the vendored bundle resolves its ONNX runtime assets with
// `new URL(asset, import.meta.url)`. Loading it by URL keeps import.meta.url
// pointing at /vendor/, so those lookups find the files sitting beside it.
// Putting it through the bundler is what previously made it fall back to a
// jsdelivr URL pinned to a transformers version we do not ship.
//
// Measured justification for existing at all: on the main thread each
// generate() call froze the page 8 times, up to ~1.5s each, which on Apple
// Silicon stalls WindowServer and freezes the whole desktop. In here the
// longest main-thread stall measured was 25ms, with zero stalls over 50ms.

let tts = null
let loading = null
let loggedOutputs = false

// The worker has no logger of its own - getLogger()/clientLog() live on the
// main thread and are unreachable from in here. So it posts a message and
// leaves batching, queuing and failure handling to kokoro-worker-loader.ts,
// which already owns the message channel back to the main thread. One
// logging path, not two.
//
// This is hand-checked against LogEvent (lib/log/types.ts) rather than
// type-checked: this file is deliberately plain JS (see file header), so
// nothing here catches a typo in a key name. Keep every event's shape - the
// `level`/`event` fields, and any extra fields - matching what LogEvent
// allows, and keep the event table in task-11b-brief.md as the source of
// truth for names and payloads.
function log(level, eventName, fields) {
  self.postMessage({ type: 'log', event: { level, event: eventName, ...fields } })
}

function errFields(err) {
  return { err: { name: err && err.name ? err.name : 'Error', message: err && err.message ? err.message : String(err) } }
}

async function load({ modelId, device, dtype }) {
  if (tts) return
  if (!loading) {
    const startedAt = Date.now()
    log('info', 'tts.worker.load.started', { device, dtype })
    loading = (async () => {
      const { KokoroTTS } = await import('/vendor/kokoro/kokoro.web.js')
      tts = await KokoroTTS.from_pretrained(modelId, {
        device,
        dtype,
        progress_callback: (info) => {
          if (info && info.status === 'progress') {
            self.postMessage({ type: 'progress', fraction: (info.progress ?? 0) / 100 })
          }
        },
      })
      log('info', 'tts.worker.load.succeeded', { durationMs: Date.now() - startedAt })
    })()
    // A failed load must not be cached as a permanent rejection: the next
    // attempt should be able to retry, exactly as the main-thread loader did.
    loading.catch((err) => {
      loading = null
      log('error', 'tts.worker.load.failed', errFields(err))
    })
  }
  await loading
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {}
  try {
    if (type === 'load') {
      await load(payload)
      self.postMessage({ id, type: 'loaded' })
      return
    }

    if (type === 'generate') {
      if (!tts) throw new Error('generate before load')
      let audio
      // No token count. The obvious way to get one is tts.stream(), which
      // yields the phonemes it produced - but its string path builds a
      // TextSplitterStream, pushes the text, and never calls close(). That
      // splitter only emits a sentence once it sees terminal punctuation
      // FOLLOWED by more text; the trailing buffer comes out of close()
      // alone. So `for await` over it hangs forever on any segment that ends
      // the text, which is every last segment and every heading. It hung
      // generation on the first chunk.
      //
      // Reported as null, which the provider already handles: it falls back
      // to measuring truncation from the audio duration. If a later
      // kokoro-js exposes the phonemizer, or fixes the string path, the
      // plumbing for an exact count is still here and still tested.
      const tokens = null
      try {
        audio = await tts.generate(payload.text, { voice: payload.voice })
      } catch (err) {
        log('error', 'tts.worker.generate.failed', {
          ...errFields(err),
          chars: payload.text.length,
        })
        throw err
      }
      if (!loggedOutputs) {
        loggedOutputs = true
        log('debug', 'tts.worker.outputs', {
          samples: audio.audio.length,
          durationCount: audio.durations ? audio.durations.length : null,
          phonemeChars: audio.phonemes ? audio.phonemes.length : null,
        })
      }
      // Transferred, not copied. The samples are a 2.5MB Float32Array and a
      // structured-clone copy would put that cost straight back onto the main
      // thread this worker exists to keep free. The durations are small but
      // ride along the same way.
      const transfer = [audio.audio.buffer]
      if (audio.durations) transfer.push(audio.durations.buffer)
      self.postMessage(
        {
          id,
          type: 'generated',
          audio: audio.audio,
          samplingRate: audio.samplingRate,
          durations: audio.durations ?? null,
          phonemes: audio.phonemes ?? null,
          tokens,
        },
        transfer,
      )
      return
    }

    throw new Error(`Unknown message type: ${String(type)}`)
  } catch (err) {
    self.postMessage({
      id,
      type: 'error',
      name: err && err.name ? err.name : 'Error',
      message: err && err.message ? err.message : String(err),
    })
  }
}
