import { DEFAULT_PIPER_VOICE } from './piper-voices'

/**
 * The voice progress is read under when a book has none saved. Renditions are
 * keyed (chunkId, providerId, voiceId), so it has to be one the browser
 * catalogue offers: any other id matches no rendition and reads as "0 done".
 */
export const DEFAULT_VOICE = DEFAULT_PIPER_VOICE
