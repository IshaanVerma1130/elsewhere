/**
 * The byte estimate's two constants, on their own so a CLIENT component can
 * import them without dragging `lib/storage/quota.ts` - and the `db` (and
 * therefore `pg`) it imports - into the browser bundle.
 *
 * quota.ts's `estimateRunBytes` is the server's own estimate, computed from
 * the real character counts it can query; the Studio's "Store in" fit
 * preview (Task 16A, spec ¤12) needs the SAME formula against the
 * manifest's `textLength` fields it already has on the client, so a
 * reservation's own 409 quota answer and the preview shown before it agree
 * on the number to within rounding.
 */

/** Measured on Kokoro: 15.8 characters per second of speech, at 64 kbps (8,000 B/s). */
export const BYTES_PER_CHAR = 506

/**
 * Piper speaks slower: ljspeech measured 12.9 characters a second on verse
 * (622 B/char), past Kokoro's figure even with the margin, so a Piper run
 * sized by Kokoro's outgrew its reservation and its last passage was
 * refused. 12.3 a second here, so the margin still has room over 622.
 */
export const PIPER_BYTES_PER_CHAR = 650

export const ESTIMATE_MARGIN = 1.15

/** Bytes of 64 kbps MP3 a run should reserve for this many characters, by the engine (rendition provider id) that will speak them. */
export function estimateAudioBytes(chars: number, providerId: string): number {
  const perChar = providerId === 'piper' ? PIPER_BYTES_PER_CHAR : BYTES_PER_CHAR
  return Math.ceil(chars * perChar * ESTIMATE_MARGIN)
}
