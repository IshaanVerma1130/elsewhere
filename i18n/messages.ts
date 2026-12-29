import { DEFAULT_LOCALE, type Locale } from './config'
import { NAMESPACES, type Namespace } from './namespaces'

export type Messages = { [key: string]: string | Messages }

async function loadNamespace(locale: Locale, ns: Namespace): Promise<Messages> {
  try {
    // A template import: the bundler includes every messages/*/*.json.
    return (await import(`../messages/${locale}/${ns}.json`)).default as Messages
  } catch {
    return {}
  }
}

/** `over` laid on `base`, key by key, so a missing translation shows English. */
export function overlay(base: Messages, over: Messages): Messages {
  const out: Messages = { ...base }
  for (const [key, value] of Object.entries(over)) {
    const current = out[key]
    out[key] =
      typeof value === 'object' && typeof current === 'object' ? overlay(current, value) : value
  }
  return out
}

export async function loadMessages(locale: Locale): Promise<Messages> {
  const entries = await Promise.all(
    NAMESPACES.map(async (ns) => {
      const english = await loadNamespace(DEFAULT_LOCALE, ns)
      const own = locale === DEFAULT_LOCALE ? {} : await loadNamespace(locale, ns)
      return [ns, overlay(english, own)] as const
    }),
  )
  return Object.fromEntries(entries)
}
