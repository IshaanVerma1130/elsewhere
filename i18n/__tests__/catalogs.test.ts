import { describe, expect, it } from 'vitest'
import { checkCatalogs, checkKeyUsage } from '../check'

/*
 * What goes wrong with translations is silent: a message with a stray
 * brace throws only when its page renders in that language, a dropped
 * {name} prints nothing, and a typo'd key prints the key. This reads every
 * catalog and every literal t('key') in the source, so the failure lands in
 * CI rather than on a French reader's screen. Untranslated keys are not
 * failures; they fall back to English (`npm run i18n:check` lists them).
 */
describe('message catalogs', () => {
  it('every message parses, keeps its English placeholders, and has an English original', () => {
    expect(checkCatalogs().errors).toEqual([])
  })

  it('every literal t() key in the source exists in the English catalog', () => {
    expect(checkKeyUsage()).toEqual([])
  })
})
