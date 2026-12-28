import { encodeMp3 } from '@/lib/audio/mp3'

/**
 * A few real MPEG frames. The export reads each chunk's frames to build the
 * M4B sample table, so zero-filled stand-ins are rejected as unreadable audio.
 */
export const MP3_BYTES = new Uint8Array(encodeMp3(
  Int16Array.from({ length: 2400 }, (_, i) => Math.round(Math.sin(i / 8) * 8000)),
  24000,
))

// jsdom's Blob predates Blob.arrayBuffer(); every browser the export runs in
// has it. Polyfilled here so the export reads these chunks as it does there.
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
}
