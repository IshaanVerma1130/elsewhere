/**
 * Both in-browser engines (Kokoro through transformers.js, Piper through
 * onnxruntime-web) emit float samples in [-1, 1]; the pipeline's MP3 encoder
 * takes signed 16-bit PCM. Clamping rather than letting the cast wrap is the
 * point: a wrapped sample turns a loud passage into a burst of noise.
 */
export function floatToPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
  }
  return pcm
}
