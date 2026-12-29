import { mkdir, readFile, writeFile, unlink, access, rename, stat, readdir } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { AudioStorage } from './types'

const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/_-]*\.[a-z0-9]+$/

export function assertSafeKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.includes('..')) {
    throw new Error(`Invalid storage key: ${key}`)
  }
}

export class LocalAudioStorage implements AudioStorage {
  constructor(readonly root: string) {}

  private resolve(key: string): string {
    assertSafeKey(key)
    const full = path.resolve(this.root, key)
    const root = path.resolve(this.root)
    if (full !== root && !full.startsWith(root + path.sep)) {
      throw new Error(`Invalid storage key: ${key}`)
    }
    return full
  }

  async put(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
    const full = this.resolve(key)
    await mkdir(path.dirname(full), { recursive: true })
    // Written beside the final path's filesystem, then renamed into place:
    // rename is atomic on one filesystem, so a crash or a cut upload leaves a
    // stray file in .incoming (the nightly sweep removes it), never a
    // truncated file under a real key that playback would trust.
    const incoming = path.join(path.resolve(this.root), '.incoming')
    await mkdir(incoming, { recursive: true })
    const tmp = path.join(incoming, randomUUID())
    try {
      await writeFile(tmp, bytes)
      await rename(tmp, full)
    } catch (err) {
      await unlink(tmp).catch(() => {})
      throw err
    }
  }

  async get(key: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.resolve(key)))
  }

  async size(key: string): Promise<number | null> {
    try {
      return (await stat(this.resolve(key))).size
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  read(key: string, range?: { start: number; end: number }): ReadableStream<Uint8Array> {
    const stream = createReadStream(this.resolve(key), range ? { start: range.start, end: range.end } : {})
    return Readable.toWeb(stream) as ReadableStream<Uint8Array>
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(this.resolve(key))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(this.resolve(key))
      return true
    } catch {
      return false
    }
  }

  async url(key: string): Promise<string> {
    assertSafeKey(key)
    return `/api/audio/${encodeURIComponent(key)}`
  }

  async list(prefix: 'renditions/' | 'images/'): Promise<{ key: string; modifiedMs: number }[]> {
    const root = path.resolve(this.root)
    const out: { key: string; modifiedMs: number }[] = []
    for (const file of await walk(path.join(root, prefix))) {
      const key = path.relative(root, file).split(path.sep).join('/')
      // Names the app could not have written are not ours to report.
      if (!KEY_PATTERN.test(key) || key.includes('..')) continue
      // A file listed and then removed by another process is simply gone.
      const st = await statOrNull(file)
      if (st !== null) out.push({ key, modifiedMs: st.mtimeMs })
    }
    return out
  }

  /**
   * Removes `.incoming/` files older than `olderThanMs` - a crash or a cut
   * upload left them (put writes there before renaming into place) - and
   * returns how many went. Local-only: a bucket has no such staging area.
   */
  async sweepIncoming(olderThanMs: number, now: Date): Promise<number> {
    let removed = 0
    for (const file of await walk(path.join(path.resolve(this.root), '.incoming'))) {
      // Tolerate the file already being gone by the time this reaches it.
      const st = await statOrNull(file)
      if (st !== null && now.getTime() - st.mtimeMs > olderThanMs) {
        await unlinkTolerant(file)
        removed++
      }
    }
    return removed
  }
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(full)))
    else out.push(full)
  }
  return out
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT'
}

async function statOrNull(file: string): Promise<{ mtimeMs: number } | null> {
  try {
    return await stat(file)
  } catch (err) {
    if (isEnoent(err)) return null
    throw err
  }
}

async function unlinkTolerant(file: string): Promise<void> {
  try {
    await unlink(file)
  } catch (err) {
    if (!isEnoent(err)) throw err
  }
}
