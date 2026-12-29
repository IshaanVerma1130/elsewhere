import type { OutboxEntry } from './browser-store'

export type SendResult = { ok: true; sizeBytes: number } | { ok: false; status: number; error?: string }

/**
 * XMLHttpRequest rather than fetch: fetch reports no upload progress, and
 * the transfer panel draws each passage's progress as it goes.
 */
export function sendRendition(
  entry: OutboxEntry,
  bytes: Blob,
  deviceId: string,
  durationMs: number,
  onProgress: (loaded: number) => void,
  signal: AbortSignal,
): Promise<SendResult> {
  return new Promise((resolve) => {
    // I6, final review: an already-aborted signal must not open a request at
    // all - opening one and then immediately aborting it still round-trips
    // through the browser's network stack (and, briefly, shows as an active
    // upload), for a request whose answer nobody will ever look at.
    if (signal.aborted) {
      resolve({ ok: false, status: 0 })
      return
    }
    const xhr = new XMLHttpRequest()
    const url = `/api/chunks/${entry.chunkId}/rendition?voice=${encodeURIComponent(entry.voiceId)}&duration=${durationMs}`
    xhr.open('POST', url)
    xhr.setRequestHeader('content-type', 'audio/mpeg')
    xhr.setRequestHeader('x-expected-bytes', String(bytes.size))
    xhr.setRequestHeader('x-device-id', deviceId)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => {
      let body: { sizeBytes?: number; error?: string } = {}
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // A non-JSON body (an empty response, an HTML error page from a
        // proxy) leaves `body` empty; the status check below still answers
        // correctly, it just cannot report a server-side `error` string.
      }
      if (xhr.status >= 200 && xhr.status < 300 && typeof body.sizeBytes === 'number') {
        resolve({ ok: true, sizeBytes: body.sizeBytes })
      } else {
        resolve({ ok: false, status: xhr.status, error: body.error })
      }
    }
    xhr.onerror = () => resolve({ ok: false, status: 0 })
    signal.addEventListener('abort', () => { xhr.abort(); resolve({ ok: false, status: 0 }) }, { once: true })
    xhr.send(bytes)
  })
}
