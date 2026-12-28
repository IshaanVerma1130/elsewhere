/** What we could learn about this device before committing it to anything. */
export type DeviceFacts = {
  /** Logical processors, from navigator.hardwareConcurrency, or null. */
  threads: number | null
  /** Bytes the origin may still store, or null where the browser will not say. */
  storageHeadroom: number | null
  /** Approximate RAM in GB, or null. Chrome-family only. */
  memoryGb: number | null
}

/**
 * DeviceFacts plus the readings that are only worth showing, not judging:
 * they name the machine to the reader but move no verdict, so assess()
 * never sees them. A superset, so measure() still feeds assess() as is.
 */
export type DeviceSpecs = DeviceFacts & {
  /**
   * What the browser says this machine is: a phone's own model where it
   * gives one (Android Chrome does), otherwise the kind of computer
   * ("Mac with Apple silicon"). Desktop browsers withhold the exact model
   * on purpose, so "MacBook Air" is not something any page can learn.
   */
  name: string | null
}

export type Verdict = 'ready' | 'slow' | 'tight' | 'unsupported'

export type Assessment = {
  verdict: Verdict
  /** One sentence, in the reader's terms, about what will happen. */
  headline: string
  /** The specifics, each one a thing that was actually measured. */
  reasons: string[]
}

/**
 * The model is ~305MB and a book is tens of minutes of inference. Below
 * this much free origin storage, the model cache and the audio will not
 * both fit and the browser starts evicting mid-run.
 */
const NEEDED_BYTES = 600 * 1024 * 1024

/** Under this, a browser tab holding the model for a whole session may be killed. */
const TIGHT_MEMORY_GB = 4

/**
 * What to tell someone before the download starts.
 *
 * Measured, not sniffed. A user agent string would have blocklisted
 * Safari, which shipped WebGPU in version 26 and now runs this perfectly
 * well - and would still have said yes to a four-year-old Android phone
 * that cannot hold the model. Ask the device what it can do.
 *
 * Nothing here blocks. A verdict is a warning the reader can overrule,
 * because the alternative is telling someone their own machine cannot do
 * something it may well manage. What it must never do is stay silent and
 * let them find out after a 326MB download.
 */
/**
 * The voice model a run would use: Kokoro's one 305MB model by default, or
 * a Piper voice, which is a sixth of the size and fast even on one thread.
 */
export type ModelCost = { engine: 'kokoro' | 'piper' | 'supertonic'; sizeMb: number }

const KOKORO_COST: ModelCost = { engine: 'kokoro', sizeMb: 305 }

/** Piper holds a 64-137MB model; a tab under this much memory is the one at risk. */
const PIPER_TIGHT_MEMORY_GB = 2

/** Supertonic puts about 400MB of weights on the GPU, which shares memory with the page. */
const SUPERTONIC_TIGHT_MEMORY_GB = 4

export function assess(facts: DeviceFacts, model: ModelCost = KOKORO_COST): Assessment {
  const reasons: string[] = []
  // Not Kokoro: judged by its model's size, not by processor threads (Supertonic
  // runs on the GPU, Piper is fast on one thread).
  const piper = model.engine !== 'kokoro'

  // Kokoro q4 on 4 ONNX threads ran 2.15x real time on an 8-core M3. ONNX
  // Runtime takes half the cores, so under 4 it gets one thread and falls
  // behind playback. Piper ran 7x real time on one thread, so it is not
  // judged on this.
  const slow = !piper && facts.threads !== null && facts.threads < 4
  if (slow) {
    reasons.push(
      `${facts.threads} processor threads. Narration may come more slowly than you listen, so a full book could take hours.`,
    )
  }
  // The model plus room for the audio, scaled from Kokoro's 600MB for 305MB.
  const needed = piper ? (model.sizeMb + 300) * 1024 * 1024 : NEEDED_BYTES
  if (facts.storageHeadroom !== null && facts.storageHeadroom < needed) {
    const mb = Math.round(facts.storageHeadroom / (1024 * 1024))
    reasons.push(
      `Only about ${mb}MB of space left for this site. The voice model alone is ${model.sizeMb}MB, and your audio is stored here too.`,
    )
  }
  if (facts.memoryGb !== null && facts.memoryGb <= (model.engine === 'supertonic' ? SUPERTONIC_TIGHT_MEMORY_GB : piper ? PIPER_TIGHT_MEMORY_GB : TIGHT_MEMORY_GB)) {
    reasons.push(
      `About ${facts.memoryGb}GB of memory. Generating holds the voice model in memory for the whole session, and this browser may close the tab to reclaim it.`,
    )
  }

  if (reasons.length === 0) {
    return {
      verdict: 'ready',
      headline: 'This device can generate narration.',
      reasons: [],
    }
  }

  // Too few threads is the one that changes the kind of experience rather
  // than the odds of it, so it names the verdict when present.
  const verdict: Verdict = slow ? 'slow' : 'tight'
  return {
    verdict,
    headline:
      verdict === 'slow'
        ? 'Narration will be slow on this device.'
        : 'This device may struggle to generate narration.',
    reasons,
  }
}

/** Ask the browser what it can do. Every answer is optional. */
export async function measure(): Promise<DeviceSpecs> {
  const nav = typeof navigator === 'undefined' ? undefined : navigator

  let storageHeadroom: number | null = null
  try {
    const est = await nav?.storage?.estimate?.()
    if (est && typeof est.quota === 'number') storageHeadroom = est.quota - (est.usage ?? 0)
  } catch {
    storageHeadroom = null
  }

  const memoryGb = (nav as { deviceMemory?: number } | undefined)?.deviceMemory ?? null

  const threads = nav?.hardwareConcurrency || null

  let name: string | null = null
  try {
    const uaData = (nav as { userAgentData?: UaData } | undefined)?.userAgentData
    const hints = uaData ? await uaData.getHighEntropyValues(['model', 'platform', 'architecture']) : null
    name = nameDevice({
      model: hints?.model ?? null,
      platform: hints?.platform ?? uaData?.platform ?? null,
      architecture: hints?.architecture ?? null,
      mobile: uaData?.mobile ?? null,
      userAgent: nav?.userAgent ?? '',
    })
  } catch {
    name = null
  }

  return { storageHeadroom, memoryGb, threads, name }
}

type UaData = {
  platform?: string
  mobile?: boolean
  getHighEntropyValues(hints: string[]): Promise<{ model?: string; platform?: string; architecture?: string }>
}

/** A name for the machine from what the browser will say; null when it says nothing usable. */
export function nameDevice(d: {
  model: string | null
  platform: string | null
  architecture: string | null
  mobile: boolean | null
  userAgent: string
}): string | null {
  if (d.model) return d.model
  const ua = d.userAgent
  // Safari has no userAgentData; its user agent still names the device class.
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && d.mobile)) return 'iPad'
  const platform = d.platform ?? (/Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : null)
  switch (platform) {
    case 'macOS':
      return d.architecture === 'arm' ? 'Mac with Apple silicon' : d.architecture === 'x86' ? 'Mac with Intel' : 'Mac'
    case 'Windows':
      return 'Windows PC'
    case 'Chrome OS':
    case 'ChromeOS':
      return 'Chromebook'
    case 'Android':
      return d.mobile === false ? 'Android tablet' : 'Android phone'
    case 'Linux':
      return 'Linux computer'
    default:
      return null
  }
}
