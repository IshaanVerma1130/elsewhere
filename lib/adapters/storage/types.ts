export interface AudioStorage {
  /**
   * Atomic against a crashed process or a cut write: a reader never sees a
   * half-written object under `key`. Not durable across power loss - nothing
   * is fsynced, so a write that returned may still be lost with the page cache.
   */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array>
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  url(key: string): Promise<string>
  /** The object's size in bytes, or null when there is no such object. */
  size(key: string): Promise<number | null>
  /** The bytes from `start` to `end` inclusive, or all of them. */
  read(key: string, range?: { start: number; end: number }): ReadableStream<Uint8Array>
  /**
   * Every object under `prefix` that the app could have written (a key that
   * passes assertSafeKey), with when it was last modified. Order is not
   * promised. The sweep's only way to see what is stored, so it works the
   * same on disk and in a bucket.
   */
  list(prefix: 'renditions/' | 'images/'): Promise<{ key: string; modifiedMs: number }[]>
}
