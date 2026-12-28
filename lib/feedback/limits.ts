/**
 * What a feedback message may carry. Shared by the modal and the route so
 * the browser refuses what the server would, before anything is uploaded.
 */
export const FEEDBACK_MAX_MESSAGE = 5000
export const FEEDBACK_MAX_FILES = 5
/**
 * Raw bytes across every attachment. Mail carries them base64-encoded, a
 * third larger again, and Resend refuses a message over 40 MB: 24 MB leaves
 * room for that growth and the text.
 */
export const FEEDBACK_MAX_TOTAL_BYTES = 24 * 1024 * 1024

/**
 * An allowlist, not `image/*` and `video/*`: an SVG is an image, and one
 * opened from a mail client can carry script.
 */
export const FEEDBACK_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
] as const

/** Why a set of files cannot be sent, or null when it can. */
export function attachmentProblem(files: readonly { name: string; size: number; type: string }[]): string | null {
  if (files.length > FEEDBACK_MAX_FILES) return `Attach at most ${FEEDBACK_MAX_FILES} files.`
  const bad = files.find((f) => !(FEEDBACK_TYPES as readonly string[]).includes(f.type))
  if (bad) return `${bad.name} is not an image or video we can accept.`
  const total = files.reduce((n, f) => n + f.size, 0)
  if (total > FEEDBACK_MAX_TOTAL_BYTES) {
    return `Attachments come to more than ${FEEDBACK_MAX_TOTAL_BYTES / 1024 / 1024} MB together.`
  }
  return null
}
