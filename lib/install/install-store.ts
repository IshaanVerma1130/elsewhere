import { readInstallEnv, type InstallEnv } from './install-context'

/**
 * The browser's offer to install, kept from the moment it is made.
 *
 * Chrome and Edge fire `beforeinstallprompt` once, when they decide the app
 * can be installed - usually long before anyone opens the install dialog. If
 * nothing is listening then, the offer is gone, so the listener lives at the
 * app root (InstallCapture) and the event waits here for a click.
 */
export type InstallPromptEvent = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallState = { prompt: InstallPromptEvent | null; installedHere: boolean }

let state: InstallState = { prompt: null, installedHere: false }
const listeners = new Set<() => void>()

function set(next: InstallState) {
  state = next
  listeners.forEach((l) => l())
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getInstallState = (): InstallState => state

let started = false

/** Idempotent: the root calls it on mount, and a remount must not double up. */
export function captureInstallEvents(): void {
  if (started || typeof window === 'undefined') return
  started = true
  window.addEventListener('beforeinstallprompt', (e) => {
    // Without this the browser shows its own banner and lets the event go;
    // with it, the event is ours to fire from the button.
    e.preventDefault()
    set({ ...state, prompt: e as InstallPromptEvent })
  })
  window.addEventListener('appinstalled', () => set({ prompt: null, installedHere: true }))
}

/**
 * Opens the browser's own install prompt. The event works once, so it is let
 * go first: a dismissed prompt is not offered again until the browser makes
 * a fresh offer.
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = state.prompt
  if (!event) return 'unavailable'
  set({ ...state, prompt: null })
  await event.prompt()
  return (await event.userChoice).outcome
}

let env: InstallEnv | null = null
/** Read once on the client; null on the server, which knows nothing of the browser. */
export function getInstallEnv(): InstallEnv | null {
  if (typeof window === 'undefined') return null
  return (env ??= readInstallEnv())
}
