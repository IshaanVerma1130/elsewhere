import type { Espeak } from './piper-phonemize'

/** The slice of the `espeak-ng` package's Emscripten module this uses. */
export type EspeakNgModule = {
  FS: { writeFile(path: string, data: Uint8Array): void; readFile(path: string, opts: { encoding: 'utf8' }): string }
}
export type EspeakNgFactory = (options: {
  arguments: string[]
  print(line: string): void
  printErr(line: string): void
  preRun: ((module: EspeakNgModule) => void)[]
  instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): object
}) => Promise<EspeakNgModule>

/**
 * eSpeak NG with every language, for the voices `phonemizer` (English only)
 * cannot read. The package is eSpeak's own command line compiled to WASM, so
 * each call is one run of it: the text goes in a file (arguments mangle
 * anything past ASCII), `--ipa` writes the phonemes, one clause a line, the
 * way `phonemizer` returns them.
 *
 * The 18 MB module is compiled once, by the caller, and each run only
 * instantiates it, about 40 ms. A run gets a fresh heap, so nothing one
 * sentence leaves behind reaches the next.
 */
export function createEspeakNg(factory: EspeakNgFactory, compiled: () => Promise<WebAssembly.Module>): Espeak {
  return async (text, language) => {
    const wasm = await compiled()
    const module = await factory({
      arguments: ['--phonout', 'out.txt', '-q', '--ipa', '-v', language, '-f', 'in.txt'],
      print: () => {},
      printErr: () => {},
      preRun: [(m) => m.FS.writeFile('in.txt', new TextEncoder().encode(text))],
      instantiateWasm(imports, done) {
        void WebAssembly.instantiate(wasm, imports).then(done)
        return {}
      },
    })
    return module.FS.readFile('out.txt', { encoding: 'utf8' })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  }
}
