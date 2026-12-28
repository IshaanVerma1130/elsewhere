/**
 * What the voice is given for a piece of text, and how it will say it.
 *
 *   npx tsx scripts/narration-say.mts "In 1879 the EMA/SMA cross was a WIN."
 *   npx tsx scripts/narration-say.mts --file passage.txt --lang en-gb-x-rp
 *
 * Prints each line three ways: as written, as the narration rules rewrite
 * it, and as the phonemes eSpeak gives Piper for that. The phonemes are the
 * evidence: a rule that reads right as text can still be said wrong ("E M
 * A" ends on the article), and this is the only place that shows.
 */
import { readFileSync } from 'node:fs'
import { phonemize } from 'phonemizer'
import { normalizeRulesWithMap } from '@/lib/adapters/normalizer/mapped-text'
import { piperPhonemes, type Espeak } from '@/lib/adapters/tts/piper-phonemize'

const args = process.argv.slice(2)
const take = (flag: string): string | undefined => {
  const i = args.indexOf(flag)
  return i < 0 ? undefined : args.splice(i, 2)[1]
}
const file = take('--file')
const lang = take('--lang') ?? 'en-us'
const lines = (file ? readFileSync(file, 'utf8') : args.join(' ')).split('\n').filter((l) => l.trim())

for (const line of lines) {
  const said = normalizeRulesWithMap(line).text
  const phonemes = await piperPhonemes(said, phonemize as unknown as Espeak, lang)
  console.log(`${line}\n  rules:    ${said}\n  phonemes: ${phonemes.replace(/\n/g, ' | ')}\n`)
}
