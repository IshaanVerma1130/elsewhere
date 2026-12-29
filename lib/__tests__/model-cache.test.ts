import { describe, it, expect, vi, afterEach } from 'vitest'
import { modelCached } from '../model-cache'
import { KOKORO_MODEL_ID } from '@/lib/adapters/tts/kokoro-backend'

afterEach(() => vi.unstubAllGlobals())

function stubCache(urls: string[]) {
  vi.stubGlobal('caches', {
    open: vi.fn().mockResolvedValue({
      keys: vi.fn().mockResolvedValue(urls.map((url) => ({ url }))),
    }),
  })
}

describe('whether the voice model is already here', () => {
  it('says so when the q4 model is in the cache', async () => {
    stubCache([`https://huggingface.co/${KOKORO_MODEL_ID}/resolve/main/onnx/model_q4.onnx`])
    expect(await modelCached()).toBe(true)
  })

  it('says not when nothing matching is cached', async () => {
    // A wrong "already here" would skip telling someone about a 305MB
    // download they are about to start on a metered connection.
    stubCache(['https://example.com/unrelated.onnx'])
    expect(await modelCached()).toBe(false)
  })

  it('says not when the cache cannot be opened', async () => {
    vi.stubGlobal('caches', { open: vi.fn().mockRejectedValue(new Error('denied')) })
    expect(await modelCached()).toBe(false)
  })

  // Regression: a cached copy of another precision used to read as
  // "already here". Readers who generated before the move to q4 hold the
  // fp32 or q8 file; they must still be told about the q4 download.
  it('says not when only an older precision is cached', async () => {
    stubCache([
      `https://huggingface.co/${KOKORO_MODEL_ID}/resolve/main/onnx/model.onnx`,
      `https://huggingface.co/${KOKORO_MODEL_ID}/resolve/main/onnx/model_quantized.onnx`,
    ])
    expect(await modelCached()).toBe(false)
  })
})
