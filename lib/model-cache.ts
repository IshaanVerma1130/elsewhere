import { KOKORO_MODEL_ID } from '@/lib/adapters/tts/kokoro-backend'

/** The Cache API bucket transformers.js stores downloaded model files in. */
const TRANSFORMERS_CACHE = 'transformers-cache'

/**
 * The file transformers.js requests for q4 (its DEFAULT_DTYPE_SUFFIX_MAPPING
 * gives q4 the `_q4` suffix). Matched exactly: a cache that still holds an
 * fp32 or q8 copy from before Kokoro moved to q4 says nothing about q4.
 */
const MODEL_FILE = '/onnx/model_q4.onnx'

/**
 * Whether this browser already holds the Kokoro model it would request.
 *
 * Only used to change one sentence: someone who downloaded the model last
 * week should not be warned about a 305MB download they will not make.
 * Any doubt answers false, because the cost of a wrong "yes" is a download
 * nobody was told about.
 *
 * Matched by exact filename, not merely "some .onnx file for this model":
 * a real cache accumulates every precision a device has ever asked for
 * (`model.onnx` and `model_quantized.onnx` from before the move to q4 can
 * sit beside `model_q4.onnx`), and neither says q4 has been fetched.
 */
export async function modelCached(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false
    const cache = await caches.open(TRANSFORMERS_CACHE)
    const keys = await cache.keys()
    return keys.some((req) => req.url.includes(KOKORO_MODEL_ID) && req.url.endsWith(MODEL_FILE))
  } catch {
    return false
  }
}
