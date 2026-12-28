// onnxruntime-web ships types, but its package.json `exports` map does not
// point at them, so TypeScript's bundler resolution cannot find them. This is
// only the slice lib/adapters/tts/piper-worker-entry.ts touches.
declare module 'onnxruntime-web' {
  export const env: { wasm: { wasmPaths: string; numThreads: number } }
  export class Tensor {
    constructor(type: 'int64' | 'float32', data: BigInt64Array | Float32Array, dims: number[])
  }
  export class InferenceSession {
    static create(model: Uint8Array, options?: { executionProviders?: string[] }): Promise<InferenceSession>
    readonly outputNames: readonly string[]
    run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>
  }
}
