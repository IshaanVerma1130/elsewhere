import { describe, expect, it } from 'vitest'
import * as ort from 'onnxruntime-web'
import { exposePiperDurations } from '../piper-onnx-patch'

// Just enough of onnx.proto, written by hand, for a two-node graph:
// X -> <op> named '/Ceil' -> C -> Identity -> output.
const enc = new TextEncoder()
function varint(n: number): number[] {
  const o: number[] = []
  while (n > 0x7f) {
    o.push((n & 0x7f) | 0x80)
    n = Math.floor(n / 128)
  }
  o.push(n)
  return o
}
const ld = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]
const vi = (field: number, n: number) => [...varint(field * 8), ...varint(n)]
const s = (t: string) => [...enc.encode(t)]
const node = (input: string, output: string, name: string, op: string) => [...ld(1, s(input)), ...ld(2, s(output)), ...ld(3, s(name)), ...ld(4, s(op))]
// ValueInfo: name, type { tensor_type { elem_type FLOAT, shape { dim { dim_value 3 } } } }
const valueInfo = (name: string) => [...ld(1, s(name)), ...ld(2, ld(1, [...vi(1, 1), ...ld(2, ld(1, vi(1, 3)))]))]
function tinyModel(firstOp = 'Ceil', name = '/Ceil', out = 'C'): Uint8Array {
  const graph = [
    ...ld(1, node('X', out, name, firstOp)),
    ...ld(1, node(out, 'output', '/Out', 'Identity')),
    ...ld(2, s('g')),
    ...ld(11, valueInfo('X')),
    ...ld(12, valueInfo('output')),
  ]
  // ir_version 8, graph, opset_import { version 13 }
  return Uint8Array.from([...vi(1, 8), ...ld(7, graph), ...ld(8, vi(2, 13))])
}

describe('exposePiperDurations', () => {
  it('makes the /Ceil node’s output a graph output the runtime returns', async () => {
    // Stock Piper voices compute each phoneme's length but do not output it;
    // without it read-along has no word timings. The patch must produce a
    // model ONNX Runtime still accepts, with the durations as an output.
    const { model, durations } = exposePiperDurations(tinyModel())
    expect(durations).toBe('C')
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
    const out = await session.run({ X: new ort.Tensor('float32', Float32Array.of(0.2, 1.5, 2), [3]) })
    expect(Array.from(out[durations!].data)).toEqual([1, 2, 2])
  })

  it('finds the durations in older exports, where the node is Ceil_NNNN with output w_ceil', () => {
    // libritts-high, ryan-high and sam-medium were exported by an older
    // Piper: the same node, named by number. Matched by name alone, three
    // of the 38 voices had no read-along.
    expect(exposePiperDurations(tinyModel('Ceil', 'Ceil_5166', 'w_ceil')).durations).toBe('w_ceil')
  })

  it('leaves a model with no Ceil node untouched, so the voice still speaks without timings', () => {
    const plain = tinyModel('Floor')
    const result = exposePiperDurations(plain)
    expect(result.durations).toBeNull()
    expect(result.model).toBe(plain)
  })
})
