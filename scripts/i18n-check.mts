/**
 * Lists what is untranslated and fails on anything that would break a page.
 *
 *     npm run i18n:check            # report
 *     npm run i18n:check -- --strict   # also fail while anything is untranslated
 */
import { checkCatalogs, checkKeyUsage } from '../i18n/check'

const { errors, missing } = checkCatalogs()
const problems = [...errors, ...checkKeyUsage()]
for (const p of problems) console.error(p)
for (const [locale, n] of Object.entries(missing)) console.log(`${locale}: ${n} untranslated`)
const untranslated = Object.values(missing).some((n) => n > 0)
process.exit(problems.length > 0 || (process.argv.includes('--strict') && untranslated) ? 1 : 0)
