import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser'
import { DEFAULT_LOCALE, LOCALES, type Locale } from './config'
import { NAMESPACES } from './namespaces'

type Tree = { [key: string]: string | Tree }
export type Catalog = Map<string, string>

const ROOT = path.resolve(__dirname, '..')

/** Every message of one locale as "namespace.dotted.key" -> text. */
export function readCatalog(locale: Locale): Catalog {
  const out: Catalog = new Map()
  const walk = (prefix: string, node: string | Tree) => {
    if (typeof node === 'string') out.set(prefix, node)
    else for (const [k, v] of Object.entries(node)) walk(`${prefix}.${k}`, v)
  }
  for (const ns of NAMESPACES) {
    const file = path.join(ROOT, 'messages', locale, `${ns}.json`)
    if (!existsSync(file)) continue
    walk(ns, JSON.parse(readFileSync(file, 'utf8')) as Tree)
  }
  return out
}

/** What a translation must keep from its English: argument names and rich-text tags. */
function shape(ast: MessageFormatElement[], into = new Set<string>()): Set<string> {
  for (const el of ast) {
    if (el.type === TYPE.literal || el.type === TYPE.pound) continue
    into.add(el.type === TYPE.tag ? `<${el.value}>` : `{${el.value}}`)
    if (el.type === TYPE.plural || el.type === TYPE.select) {
      for (const option of Object.values(el.options)) shape(option.value, into)
    }
    if (el.type === TYPE.tag) shape(el.children, into)
  }
  return into
}

function shapeOf(text: string): Set<string> | Error {
  try {
    return shape(parse(text))
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err))
  }
}

export interface CatalogReport {
  /** Invalid ICU, a key English lacks, or a placeholder that differs from English. */
  errors: string[]
  /** English keys a locale has not translated yet. */
  missing: Record<string, number>
}

export function checkCatalogs(): CatalogReport {
  const errors: string[] = []
  const missing: Record<string, number> = {}
  const english = readCatalog(DEFAULT_LOCALE)
  const englishShapes = new Map<string, Set<string>>()
  for (const [key, text] of english) {
    const s = shapeOf(text)
    if (s instanceof Error) errors.push(`${DEFAULT_LOCALE}: ${key}: invalid message (${s.message})`)
    else englishShapes.set(key, s)
  }
  for (const locale of LOCALES) {
    if (locale === DEFAULT_LOCALE) continue
    const catalog = readCatalog(locale)
    for (const [key, text] of catalog) {
      const base = englishShapes.get(key)
      if (!english.has(key)) {
        errors.push(`${locale}: ${key}: no such key in English`)
        continue
      }
      const s = shapeOf(text)
      if (s instanceof Error) {
        errors.push(`${locale}: ${key}: invalid message (${s.message})`)
      } else if (base && [...base].sort().join() !== [...s].sort().join()) {
        errors.push(`${locale}: ${key}: placeholders ${[...s].sort().join(' ') || '(none)'} differ from English ${[...base].sort().join(' ') || '(none)'}`)
      }
    }
    missing[locale] = [...english.keys()].filter((k) => !catalog.has(k)).length
  }
  return { errors, missing }
}

const SOURCE_DIRS = ['app', 'components', 'lib', 'hooks', 'i18n', 'stores']

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === '__tests__' || name === 'node_modules') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(full)
  }
  return out
}

/**
 * Keys written as string literals in `t('key')` that English does not have.
 * Only files that open exactly one namespace are read: with two, which `t`
 * a call belongs to is not knowable from text.
 */
export function checkKeyUsage(): string[] {
  const english = readCatalog(DEFAULT_LOCALE)
  const errors: string[] = []
  const opens = /(?:useTranslations|getTranslations)\(\s*(?:\{\s*(?:locale:[^,}]+,\s*)?namespace:\s*)?['"]([\w.-]+)['"]/g
  const call = /(?<![\w.$])t(?:\.rich|\.raw|\.markup|\.has)?\(\s*(['"])([^'"$\\]+)\1/g
  for (const dir of SOURCE_DIRS) {
    const base = path.join(ROOT, dir)
    if (!existsSync(base)) continue
    for (const file of sourceFiles(base)) {
      const text = readFileSync(file, 'utf8')
      const namespaces = new Set([...text.matchAll(opens)].map((m) => m[1]))
      if (namespaces.size !== 1) continue
      const [ns] = namespaces
      for (const m of text.matchAll(call)) {
        if (!english.has(`${ns}.${m[2]}`)) {
          errors.push(`${path.relative(ROOT, file)}: t('${m[2]}') has no key in messages/en/${ns}.json`)
        }
      }
    }
  }
  return errors
}
