/**
 * A comic packed as RAR (CBR), opened in the browser.
 *
 * foliate reads comics only from ZIP. A RAR one - a .cbr, or a .cbz that
 * is really RAR, which is common in the wild - is unpacked here with unrar
 * (node-unrar-js, the official unrar compiled to WebAssembly) and handed to
 * foliate's own comic reader in the shape its ZIP loader would have given:
 * entries, loadBlob and getSize. From there it is the same book as a CBZ.
 *
 * The .wasm is copied beside foliate by scripts/vendor-foliate.mjs.
 */

const UNRAR_WASM = '/vendor/foliate/vendor/unrar/unrar.wasm'

/** RAR 4 and RAR 5 both open with these bytes: "Rar!", 0x1a, 0x07. */
export async function isRar(file: Blob): Promise<boolean> {
  const b = new Uint8Array(await file.slice(0, 6).arrayBuffer())
  return b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 && b[4] === 0x1a && b[5] === 0x07
}

const PICTURE = /\.(jpe?g|png|gif|bmp|webp|svg|jxl|avif)$/i

export type ComicLoader = {
  entries: { filename: string }[]
  loadBlob: (name: string) => Blob | null
  getSize: (name: string) => number
}

/** Every picture in the archive, unpacked once; foliate sorts and pages them. */
export async function rarComicLoader(file: Blob): Promise<ComicLoader> {
  const [{ createExtractorFromData }, wasm] = await Promise.all([
    import('node-unrar-js'),
    fetch(UNRAR_WASM).then((r) => {
      if (!r.ok) throw new Error(`unrar.wasm: ${r.status}`)
      return r.arrayBuffer()
    }),
  ])
  const extractor = await createExtractorFromData({ wasmBinary: wasm, data: await file.arrayBuffer() })
  const { files } = extractor.extract({ files: (h) => !h.flags.directory && PICTURE.test(h.name) })
  const pictures = new Map<string, Blob>()
  // The generator does the unpacking; it must be run to the end.
  for (const { fileHeader, extraction } of files) {
    if (extraction) pictures.set(fileHeader.name, new Blob([extraction as Uint8Array<ArrayBuffer>]))
  }
  return {
    entries: [...pictures.keys()].map((filename) => ({ filename })),
    loadBlob: (name) => pictures.get(name) ?? null,
    getSize: (name) => pictures.get(name)?.size ?? 0,
  }
}
