'use client'

import { useActionState } from 'react'
import { useTranslations } from 'next-intl'
import { updatePassword } from '@/app/account/actions'
import { SECONDARY } from './buttons'

const INPUT =
  'h-10 w-full rounded-control border border-field-edge bg-ground px-3 font-text text-[0.9375rem] text-ink focus-visible:border-reading'
const LABEL = 'mb-1.5 block font-text text-[0.875rem] font-semibold text-ink'

/** `min` and `max` come from the server page: the module that knows them hashes passwords, which is not for the browser. */
export function ChangePassword({ min, max }: { min: number; max: number }) {
  const t = useTranslations('account.password')
  const [result, action, pending] = useActionState(updatePassword, null)
  return (
    <form action={action} className="max-w-sm space-y-4">
      <label className="block">
        <span className={LABEL}>{t('current')}</span>
        <input name="current" type="password" required autoComplete="current-password" maxLength={max} className={INPUT} />
      </label>
      <label className="block">
        <span className={LABEL}>{t('next')}</span>
        <input name="next" type="password" required autoComplete="new-password" minLength={min} maxLength={max} className={INPUT} />
      </label>
      <button type="submit" disabled={pending} className={SECONDARY}>
        {pending ? t('working') : t('submit')}
      </button>
      {result && !pending ? (
        <p role={result === 'ok' ? 'status' : 'alert'} className="font-text text-[0.9375rem] leading-relaxed text-ink-soft">
          {t(`result.${result}`, { min })}
        </p>
      ) : null}
    </form>
  )
}
