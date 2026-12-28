import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createTranslator } from 'use-intl/core'
import { NAMESPACES } from './namespaces'

type Tree = { [key: string]: string | Tree }

let cached: Tree | undefined

/** The English catalog, read from disk, for tests that render components. */
export function englishMessages(): Tree {
  if (cached) return cached
  const out: Tree = {}
  for (const ns of NAMESPACES) {
    out[ns] = JSON.parse(readFileSync(path.resolve(__dirname, '..', 'messages', 'en', `${ns}.json`), 'utf8')) as Tree
  }
  return (cached = out)
}

export function englishTranslator(namespace?: string) {
  return createTranslator({
    locale: 'en',
    messages: englishMessages(),
    namespace: namespace as never,
    onError: (err) => {
      throw err
    },
  })
}
