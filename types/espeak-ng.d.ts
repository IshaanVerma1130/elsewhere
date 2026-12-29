// The espeak-ng package ships no types. lib/adapters/tts/espeak-ng.ts describes
// the slice of it that is used (EspeakNgFactory) and the worker casts to that.
declare module 'espeak-ng' {
  const factory: (options: Record<string, unknown>) => Promise<unknown>
  export default factory
}
