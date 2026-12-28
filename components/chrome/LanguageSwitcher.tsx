'use client'

import { useTransition } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { Listbox } from './Listbox'
import { setLocale } from '@/i18n/actions'
import { LOCALES, LOCALE_NAMES, isLocale, type Locale } from '@/i18n/config'
import { isLocalizable, localizedPath, splitLocalePath } from '@/i18n/paths'

/**
 * The reader's language. Choosing writes the cookie on the server and
 * refreshes the route, so the page re-renders in the new language without a
 * navigation and without losing the reader's place.
 */
export function LanguageSwitcher({
  side = 'up',
  align = 'start',
  inline = false,
  className = '',
}: {
  side?: 'up' | 'down'
  align?: 'start' | 'end'
  inline?: boolean
  className?: string
}) {
  const t = useTranslations('chrome')
  const current = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  const value: Locale = isLocale(current) ? current : 'en'

  return (
    <Listbox
      label={t('language.label')}
      value={value}
      side={side}
      align={align}
      inline={inline}
      disabled={pending}
      listClassName="min-w-40 whitespace-nowrap"
      className={className}
      groups={[{ options: LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] })) }]}
      onChange={(next) =>
        start(async () => {
          await setLocale(next)
          // A translated public page has one address per language, so choosing
          // a language goes there; anywhere else it is the same page, redrawn.
          const plain = splitLocalePath(pathname)?.rest ?? pathname
          if (isLocalizable(plain)) router.push(localizedPath(plain, next))
          else router.refresh()
        })
      }
    />
  )
}
