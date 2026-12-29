import type { Voice } from './types'

export type PiperVoice = Voice & {
  /** English voices only: the group heading the picker sorts them under. */
  accent?: 'American' | 'British'
  /** The voice's locale, as piper-voices names it: `de_DE`, `pt_BR`. */
  lang: string
  /** The language alone, the part of `lang` before the underscore: `de`, `pt`. What a book's text is matched to. */
  family: string
  /**
   * Set when the voice owes credit, for the Terms page. `own` is the voice's
   * own dataset (url, licence), when its licence asks for credit;
   * `viaHifi` is set when it was trained from the Hi-Fi TTS base, whose CC
   * BY 4.0 credit is owed on top.
   */
  credit?: { own: { url: string; licence: string } | null; viaHifi: boolean }
  quality: 'x_low' | 'low' | 'medium' | 'high'
  sizeMb: number
  speakers: number
  /** The training dataset's licence, from the voice's MODEL_CARD. */
  licence: string
}

/**
 * The English voices in rhasspy/piper-voices this product offers. Ids are
 * verbatim and are persisted in the rendition key, so an id is never
 * renamed - and a voice dropped from here must stay playable wherever a
 * reader already generated audio with it (RETIRED_PIPER_VOICES).
 *
 * Every voice here is one whose whole training chain allows commercial use,
 * per Piper's own list (OHF-Voice/piper1-gpl, docs/COMMERCIAL_USE.md) and
 * the voice's MODEL_CARD on rhasspy/piper-voices@main, checked 2026-11-17.
 * The `licence` is the training dataset's and the model card's Training line
 * says what each was fine-tuned from; both are in the card, which Piper says
 * to keep with a shipped voice.
 *
 * Two are here on the owner's say-so against Piper's list, which excludes
 * them: amy (her recordings have no documented licence) and bryce (his base
 * voice was never released). Accepted risk, not an oversight.
 *
 * Credit owed, and given on the Terms page (app/terms/page.tsx):
 * Hi-Fi TTS for alba, cori and jenny_dioco, the Edinburgh corpus for alba,
 * and Dioco's dataset for jenny_dioco, which must be called "Jenny".
 * The tone is the owner's own words from listening. Multi-speaker voices
 * speak as speaker 0.
 */
type Row = [id: string, name: string, who: string, tone: string, sizeMb: number, speakers: number, licence: string]
const ROWS: Row[] = [
  ['en_GB-alba-medium', 'Alba', 'female', 'young, light', 63, 1, 'CC BY 4.0'],
  ['en_GB-cori-medium', 'Cori', 'female', 'mid-age storyteller, grandmotherly', 64, 1, 'CC BY 4.0'],
  ['en_GB-jenny_dioco-medium', 'Jenny', 'female', 'clear, flat, breathy', 63, 1, 'custom, commercial use allowed'],
  ['en_US-amy-medium', 'Amy', 'female', 'calm, slow, sleepy', 63, 1, 'undocumented'],
  ['en_US-bryce-medium', 'Bryce', 'male', 'older, slow and paced, like a TV anchor', 64, 1, 'public domain'],
  ['en_US-joe-medium', 'Joe', 'male', 'mature, paced', 63, 1, 'CC0'],
  ['en_US-john-medium', 'John', 'male', 'high-pitched, expressive', 64, 1, 'public domain'],
  ['en_US-kristin-medium', 'Kristin', 'female', 'mid-age, paced', 64, 1, 'public domain'],
  ['en_US-ljspeech-medium', 'Linda', 'female', 'expressive, mid-age', 64, 1, 'public domain'],
  ['en_US-mike-medium', 'Mike', 'male', 'young, flat, quick', 63, 1, 'CC0'],
  ['en_US-norman-medium', 'Norman', 'male', 'hoarse, mid-age', 64, 1, 'public domain'],
]

function toVoice([id, name, who, tone, sizeMb, speakers, licence]: Row, several: boolean, listenOnly: boolean): PiperVoice {
  const accent = id.startsWith('en_GB') ? 'British' : 'American'
  const lang = id.split('-')[0]
  return {
    id,
    // "HFC (female)" only where one name covers two voices.
    name: several ? `${name} (${who})` : name,
    description: `${accent} ${who}, ${tone} · ${listenOnly ? 'listen only' : `${sizeMb} MB`}`,
    accent,
    lang,
    family: lang.split('_')[0],
    quality: id.split('-')[2] as PiperVoice['quality'],
    sizeMb,
    speakers,
    licence,
  }
}

/**
 * The voices in other languages (and four more in English) that Piper lists
 * as cleared for commercial use, in OHF-Voice/piper1-gpl docs/COMMERCIAL_USE.md,
 * each checked against its MODEL_CARD on rhasspy/piper-voices@main on
 * 2026-11-17: the model card names no lessac or ryan in its training.
 * Left out: zh_CN-chaowen (its phonemes are pinyin, made by a model that does
 * not run in a browser) and en_US-libritts-high (904 speakers, of whom the
 * engine would speak a random one).
 *
 * [id, name, quality, sizeMb, speakers, licence, credit URL or '', trained
 * from the Hi-Fi TTS base]. Hi-Fi TTS is CC BY 4.0, so a voice built on it
 * owes that credit as well as its own dataset's, whatever its licence.
 * Nothing is known of who speaks, so the picker says only the language.
 */
type WorldRow = [id: string, name: string, quality: string, sizeMb: number, speakers: number, licence: string, credit: string, viaHifi: boolean]
const WORLD_ROWS: WorldRow[] = [
  ['bg_BG-dimitar-medium', 'Dimitar', 'medium', 63, 1, 'CC0', '', false],
  ['bn_BD-google-medium', 'Google speakers', 'medium', 77, 16, 'CC BY-SA', 'http://www.openslr.org/37/', true],
  ['ca_ES-upc_ona-x_low', 'Ona', 'x_low', 21, 1, 'CC BY-SA', 'https://collectivat.cat/asr#upc-festcat-tts-corpora', false],
  ['ca_ES-upc_pau-x_low', 'Pau', 'x_low', 28, 1, 'CC BY-SA', 'https://collectivat.cat/asr#upc-festcat-tts-corpora', false],
  ['cs_CZ-jirka-medium', 'Jirka', 'medium', 63, 1, 'CC0', '', true],
  ['de_DE-kerstin-medium', 'Kerstin', 'medium', 63, 1, 'CC0', '', true],
  ['de_DE-mls-medium', 'LibriVox readers', 'medium', 77, 236, 'CC BY', 'http://openslr.org/94/', false],
  ['de_DE-thorsten-medium', 'Thorsten', 'medium', 63, 1, 'CC0', '', false],
  ['el_GR-rapunzelina-medium', 'Rapunzelina', 'medium', 63, 1, 'CC0', '', false],
  ['en_GB-cori-high', 'Cori', 'high', 114, 1, 'public domain', '', false],
  ['en_US-hifi_tts_92-medium', 'Cori (US)', 'medium', 63, 1, 'CC BY', 'https://www.openslr.org/109/', false],
  ['en_US-kathleen-medium', 'Kathleen', 'medium', 63, 1, 'CC0', '', true],
  ['en_US-ljspeech-high', 'Linda', 'high', 114, 1, 'public domain', '', false],
  ['es_ES-carlfm-x_low', 'Carl', 'x_low', 28, 1, 'public domain', '', false],
  ['es_ES-davefx-medium', 'Dave', 'medium', 63, 1, 'CC0', '', false],
  ['es_ES-sharvard-medium', 'Sharvard', 'medium', 77, 2, 'CC BY 3.0', 'https://datashare.ed.ac.uk/handle/10283/574', true],
  ['et_EE-news-medium', 'Newsreaders', 'medium', 77, 4, 'CC BY', 'https://metashare.ut.ee/repository/browse/speech-corpus-of-estonian-news-sentences/37b7c5d6a0d411eebb4773db10791bcfb0c0cf788d2d4030bfaf2f2e6e55dd8d/', true],
  ['fi_FI-harri-medium', 'Harri', 'medium', 63, 1, 'CC0', '', false],
  ['fr_FR-mls-medium', 'LibriVox readers', 'medium', 77, 125, 'CC BY', 'http://openslr.org/94/', false],
  ['fr_FR-siwis-medium', 'Siwis', 'medium', 63, 1, 'CC BY', 'https://datashare.is.ed.ac.uk/handle/10283/2353', true],
  ['hu_HU-anna-medium', 'Anna', 'medium', 63, 1, 'CC0', '', true],
  ['hu_HU-berta-medium', 'Berta', 'medium', 63, 1, 'CC0', '', true],
  ['hu_HU-imre-medium', 'Imre', 'medium', 63, 1, 'CC0', '', false],
  ['it_IT-paola-medium', 'Paola', 'medium', 63, 1, 'CC0', '', true],
  ['it_IT-serena-high', 'Serena', 'high', 114, 1, 'CC BY', 'https://huggingface.co/datasets/committa/serena-synthetic-it-27h', false],
  ['it_IT-serena-medium', 'Serena', 'medium', 64, 1, 'CC BY', 'https://huggingface.co/datasets/committa/serena-synthetic-it-27h', false],
  ['kk_KZ-iseke-x_low', 'Iseke', 'x_low', 28, 1, 'CC BY', 'https://github.com/IS2AI/Kazakh_TTS', false],
  ['kk_KZ-issai-high', 'ISSAI', 'high', 128, 6, 'CC BY', 'https://github.com/IS2AI/Kazakh_TTS', false],
  ['kk_KZ-raya-x_low', 'Raya', 'x_low', 28, 1, 'CC BY', 'https://github.com/IS2AI/Kazakh_TTS', false],
  ['ne_NP-chitwan-medium', 'Chitwan', 'medium', 63, 1, 'CC0', '', false],
  ['ne_NP-google-x_low', 'Google speakers', 'x_low', 28, 18, 'CC BY-SA', 'http://www.openslr.org/43/', false],
  ['nl_BE-flemishguy-medium', 'Flemish Guy', 'medium', 63, 1, 'CC0', '', false],
  ['nl_BE-nathalie-medium', 'Nathalie', 'medium', 63, 1, 'CC0', '', true],
  ['nl_BE-nathalie-x_low', 'Nathalie', 'x_low', 21, 1, 'CC0', '', false],
  ['nl_BE-rdh-medium', 'RDH', 'medium', 63, 1, 'CC0', '', false],
  ['nl_BE-rdh-x_low', 'RDH', 'x_low', 21, 1, 'CC0', '', false],
  ['nl_NL-alex-medium', 'Alex', 'medium', 63, 1, 'CC0', '', false],
  ['nl_NL-mls-medium', 'LibriVox readers', 'medium', 77, 52, 'CC BY', 'http://openslr.org/94/', false],
  ['nl_NL-pim-medium', 'Pim', 'medium', 63, 1, 'CC0', '', false],
  ['nl_NL-ronnie-medium', 'Ronnie', 'medium', 63, 1, 'CC0', '', false],
  ['no_NO-nvcc-medium', 'NVCC', 'medium', 77, 10, 'CC0', '', false],
  ['no_NO-talesyntese-medium', 'Talesyntese', 'medium', 63, 1, 'CC0', '', false],
  ['pl_PL-darkman-medium', 'Darkman', 'medium', 63, 1, 'CC0', '', false],
  ['pt_BR-cadu-medium', 'Cadu', 'medium', 63, 1, 'CC0', '', false],
  ['pt_BR-faber-medium', 'Faber', 'medium', 63, 1, 'CC0', '', true],
  ['pt_BR-jeff-medium', 'Jeff', 'medium', 63, 1, 'CC0', '', false],
  ['pt_PT-tugão-medium', 'Tugão', 'medium', 63, 1, 'CC0', '', true],
  ['ro_RO-mihai-medium', 'Mihai', 'medium', 63, 1, 'CC0', '', false],
  ['ru_RU-denis-medium', 'Denis', 'medium', 63, 1, 'CC0', '', false],
  ['ru_RU-dmitri-medium', 'Dmitri', 'medium', 63, 1, 'CC0', '', true],
  ['sk_SK-lili-medium', 'Lili', 'medium', 63, 1, 'CC0', '', true],
  ['sv_SE-nst-medium', 'NST', 'medium', 63, 1, 'CC0', '', false],
  ['uk_UA-lada-x_low', 'Lada', 'x_low', 21, 1, 'Apache 2.0', 'https://github.com/egorsmkv/ukrainian-tts-datasets/tree/main/lada', false],
  ['uk_UA-ukrainian_tts-medium', 'Ukrainian TTS', 'medium', 77, 3, 'CC0', '', false],
]

function worldVoice([id, name, quality, sizeMb, speakers, licence, credit, viaHifi]: WorldRow): PiperVoice {
  const lang = id.split('-')[0]
  const qualityLabel = quality === 'x_low' ? 'x-low' : quality
  // One name for two qualities (Serena, medium and high) must read as two voices.
  const twin =
    WORLD_ROWS.some((x) => x[0] !== id && x[0].split('-')[0] === lang && x[1] === name) ||
    ROWS.some((x) => x[0].split('-')[0] === lang && x[1] === name)
  return {
    id,
    name: twin ? `${name} (${qualityLabel})` : name,
    description: `${qualityLabel}${speakers > 1 ? `, ${speakers} speakers` : ''} · ${sizeMb} MB`,
    lang,
    family: lang.split('_')[0],
    quality: quality as PiperVoice['quality'],
    sizeMb,
    speakers,
    licence,
    ...(credit || viaHifi ? { credit: { own: credit ? { url: credit, licence } : null, viaHifi } } : {}),
  }
}

/** The Hi-Fi TTS dataset every `viaHifi` voice owes credit to. */
export const HIFI_TTS = { name: 'Hi-Fi Multi-Speaker English TTS Dataset', url: 'https://www.openslr.org/109/' }

/**
 * The voices the Terms page credits in sentences of its own (their datasets
 * are named there, with the people behind them); the page lists every other
 * voice that has a `credit` from the catalogue.
 */
export const CREDITED_BY_HAND = ['en_GB-alba-medium', 'en_GB-cori-medium', 'en_GB-jenny_dioco-medium']

/** Every voice the product offers: the English voices chosen by ear, then the cleared voices in other languages. */
export const PIPER_VOICES: PiperVoice[] = [
  ...ROWS.map((r) => toVoice(r, ROWS.filter((x) => x[1] === r[1]).length > 1, false)),
  ...WORLD_ROWS.map(worldVoice),
]

/**
 * Voices that are no longer offered because their training data does not
 * allow commercial use (non-commercial or research-only datasets, or a base
 * voice that does not). They stay known to the engine and the picker, as
 * listen only: audio a reader already made in one keeps playing under the
 * same rendition key, and Generate refuses it, as it does for Kokoro. Never
 * downloaded again, so none of their models is fetched from here on.
 * Never rename or reuse an id.
 */
const RETIRED_ROWS: Row[] = [
  ['en_GB-aru-medium', 'Aru', 'several speakers', 'flat, slow', 77, 12, 'CC BY 4.0, from lessac'],
  ['en_GB-northern_english_male-medium', 'Northern', 'male', 'young, like a newsreader in old England', 63, 1, 'CC BY-SA 4.0, from lessac'],
  ['en_GB-semaine-medium', 'Semaine', 'several speakers', 'mid-age, like a teacher', 77, 4, 'CC BY-NC-SA 4.0'],
  ['en_GB-southern_english_female-low', 'Southern', 'female', 'flat, quick', 63, 1, 'CC BY-SA 4.0, from ryan'],
  ['en_US-hfc_female-medium', 'HFC', 'female', 'bright, young, expressive', 63, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-hfc_male-medium', 'HFC', 'male', 'vocal, conversational', 63, 1, 'CC BY-NC-SA 4.0'],
  ['en_US-kathleen-low', 'Kathleen', 'female', 'older, calm', 63, 1, 'CC0, from ryan'],
  ['en_US-kusal-medium', 'Kusal', 'male', 'calm, young', 63, 1, 'undocumented, from lessac'],
  ['en_US-lessac-medium', 'Lessac', 'female', 'expressive, like a TV anchor', 63, 1, 'Blizzard 2013 research'],
  ['en_US-libritts_r-medium', 'LibriTTS-R', 'several speakers', 'young, flat, quick', 79, 904, 'CC BY 4.0, from lessac'],
  ['en_US-ryan-medium', 'Ryan', 'male', 'bright, young', 63, 1, 'CC BY-NC-SA 4.0'],
]

export const RETIRED_PIPER_VOICES: PiperVoice[] = RETIRED_ROWS.map((r) =>
  toVoice(r, RETIRED_ROWS.filter((x) => x[1] === r[1]).length > 1, true),
)

/**
 * The voice a book with no saved voice is read in. It was the default
 * before NEW_BOOK_PIPER_VOICE, so a book narrated then, without the voice
 * ever being picked, has its audio under this id: changing it would make
 * that audio vanish (audio survives updates). New books never fall back to
 * it; they are given NEW_BOOK_PIPER_VOICE when they are added. Ryan is now
 * a retired voice: such a book still plays, listen only.
 */
export const DEFAULT_PIPER_VOICE = 'en_US-ryan-medium'

/** The voice a newly added book starts in: Joe (CC0, no credit owed). Saved on the book, so it never moves. */
export const NEW_BOOK_PIPER_VOICE = 'en_US-joe-medium'

const RETIRED_IDS = new Set(RETIRED_PIPER_VOICES.map((v) => v.id))
const PIPER_IDS = new Set([...PIPER_VOICES, ...RETIRED_PIPER_VOICES].map((v) => v.id))

/**
 * Whether Piper speaks (or spoke) this voice. A retired voice still counts,
 * because the engine decides the rendition key (engineForVoice): a retired
 * voice read as Kokoro would look its audio up under a key it was never
 * stored by.
 */
export function isPiperVoice(voiceId: string): boolean {
  return PIPER_IDS.has(voiceId)
}

/** A voice that plays what it already made but is never generated in again. */
export function isRetiredPiperVoice(voiceId: string): boolean {
  return RETIRED_IDS.has(voiceId)
}

/** Where the voices live. Models are fetched with CORS, which satisfies the app's COEP require-corp. */
export const PIPER_HF_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main'

/**
 * `en_US-ljspeech-medium` -> `en/en_US/ljspeech/medium/en_US-ljspeech-medium`,
 * the path piper-voices lays its files out by. Speaker names may contain an
 * underscore but never a hyphen, so the split is unambiguous.
 */
export function piperVoicePath(voiceId: string): string {
  const [locale, speaker, quality] = voiceId.split('-')
  if (!locale || !speaker || !quality || voiceId.split('-').length !== 3) {
    throw new Error(`Not a Piper voice id: ${voiceId}`)
  }
  return `${locale.split('_')[0]}/${locale}/${speaker}/${quality}/${voiceId}`
}

/** The voices that speak one language (`de`, `pt`), every region of it. */
export function piperVoicesInLanguage(family: string): PiperVoice[] {
  return PIPER_VOICES.filter((v) => v.family === family)
}

/**
 * The voice a book in this language starts in: the first medium voice with a
 * single speaker (the quality and size most are made in), else the first one
 * there is. English keeps its own choice, NEW_BOOK_PIPER_VOICE. Null when
 * the language has no voice.
 */
export function defaultPiperVoiceForLanguage(family: string): string | null {
  if (family === 'en') return NEW_BOOK_PIPER_VOICE
  const voices = piperVoicesInLanguage(family)
  return (voices.find((v) => v.quality === 'medium' && v.speakers === 1) ?? voices[0])?.id ?? null
}
