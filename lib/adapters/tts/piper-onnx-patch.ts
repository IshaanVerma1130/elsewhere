/**
 * Exposes a stock Piper voice's phoneme durations, in the browser, so
 * read-along works without hosting patched models.
 *
 * Piper's VITS export computes each phoneme's length (the `/Ceil` node,
 * or `Ceil_NNNN` with output `w_ceil` in older exports: frames of 256
 * samples) but does not output it. Making that tensor a graph
 * output is one appended field in the protobuf: a ValueInfoProto in
 * GraphProto.output (field 12), with the graph's length prefix rewritten.
 * Nothing is renamed and no weights move. Measured 4-12 ms per 63 MB model;
 * on 8 voices sum(durations) * 256 equalled the waveform length exactly.
 *
 * Any surprise (no graph, no /Ceil node, a wire type this does not read)
 * returns the model untouched and `durations: null`: the voice speaks, it
 * just has no word timings.
 */
type Field = { field: number; wire: number; start: number; end: number; headerStart: number }

function readVarint(b: Uint8Array, p: number): [number, number] {
  let v = 0
  let shift = 0
  for (;;) {
    if (p >= b.length) throw new Error('truncated varint')
    const x = b[p++]
    v += (x & 0x7f) * 2 ** shift
    if (!(x & 0x80)) return [v, p]
    shift += 7
  }
}

function varint(v: number): number[] {
  const out: number[] = []
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return out
}

function* fields(b: Uint8Array, start: number, end: number): Generator<Field> {
  let p = start
  while (p < end) {
    const headerStart = p
    let key: number
    ;[key, p] = readVarint(b, p)
    const field = Math.floor(key / 8)
    const wire = key & 7
    if (wire === 0) {
      const s = p
      ;[, p] = readVarint(b, p)
      yield { field, wire, start: s, end: p, headerStart }
    } else if (wire === 2) {
      let len: number
      ;[len, p] = readVarint(b, p)
      yield { field, wire, start: p, end: p + len, headerStart }
      p += len
    } else if (wire === 5) {
      yield { field, wire, start: p, end: p + 4, headerStart }
      p += 4
    } else if (wire === 1) {
      yield { field, wire, start: p, end: p + 8, headerStart }
      p += 8
    } else {
      throw new Error(`wire type ${wire}`)
    }
  }
}

const decoder = new TextDecoder()
const encoder = new TextEncoder()
const lengthDelimited = (field: number, bytes: number[]) => [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes]

export function exposePiperDurations(model: Uint8Array): { model: Uint8Array; durations: string | null } {
  try {
    let graph: Field | undefined
    for (const f of fields(model, 0, model.length)) if (f.field === 7 && f.wire === 2) graph = f
    if (!graph) return { model, durations: null }

    let durations: string | null = null
    for (const n of fields(model, graph.start, graph.end)) {
      if (n.field !== 1 || n.wire !== 2) continue
      let name = ''
      let op = ''
      let firstOutput: string | null = null
      for (const x of fields(model, n.start, n.end)) {
        const text = () => decoder.decode(model.subarray(x.start, x.end))
        if (x.field === 3) name = text()
        else if (x.field === 4) op = text()
        else if (x.field === 2 && firstOutput === null) firstOutput = text()
      }
      // Current exports name the node '/Ceil'; older ones (libritts-high,
      // ryan-high, sam-medium) number it, Ceil_NNNN, with output 'w_ceil'.
      if (op === 'Ceil' && firstOutput && (name === '/Ceil' || firstOutput === 'w_ceil')) durations = firstOutput
    }
    if (!durations) return { model, durations: null }

    // GraphProto.output += ValueInfoProto { name, type { tensor_type { elem_type: FLOAT } } }
    const extra = lengthDelimited(12, [
      ...lengthDelimited(1, [...encoder.encode(durations)]),
      ...lengthDelimited(2, lengthDelimited(1, [8, 1])),
    ])
    const header = [...varint(7 * 8 + 2), ...varint(graph.end - graph.start + extra.length)]
    const out = new Uint8Array(model.length - (graph.start - graph.headerStart) + header.length + extra.length)
    let o = 0
    out.set(model.subarray(0, graph.headerStart), o)
    o += graph.headerStart
    out.set(header, o)
    o += header.length
    out.set(model.subarray(graph.start, graph.end), o)
    o += graph.end - graph.start
    out.set(extra, o)
    o += extra.length
    out.set(model.subarray(graph.end), o)
    return { model: out, durations }
  } catch {
    return { model, durations: null }
  }
}
