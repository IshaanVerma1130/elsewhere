import { cookies, headers } from 'next/headers'
import { getRequestConfig } from 'next-intl/server'
import { LOCALE_COOKIE, isLocale, resolveLocale } from './config'
import { LOCALE_HEADER } from './paths'
import { loadMessages } from './messages'

export default getRequestConfig(async () => {
  const [jar, incoming] = await Promise.all([cookies(), headers()])
  // The URL's language (/fr/...) beats the saved choice: it is the address the reader asked for.
  const fromUrl = incoming.get(LOCALE_HEADER)
  const locale = isLocale(fromUrl)
    ? fromUrl
    : resolveLocale(jar.get(LOCALE_COOKIE)?.value, incoming.get('accept-language'))
  return { locale, messages: await loadMessages(locale) }
})
