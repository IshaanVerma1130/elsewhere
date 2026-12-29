import './signin.css'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { auth } from '@/lib/auth'
import { needsFirstAccount, signupOpen } from '@/lib/auth/accounts'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'
import { safeCallbackPath } from '@/lib/nav/sign-in'
import { PendingButton } from '@/components/chrome/PendingButton'
import { AppIcon } from '@/components/binding/AppIcon'
import { BRAND } from '@/lib/brand'
import { signIn, signUp } from './actions'
import { ThemeButton } from './ThemeButton'

/** What actions.ts may put in ?error=, so an invented one shows nothing. */
const PROBLEMS = ['credentials', 'invalidEmail', 'passwordLength', 'emailTaken', 'signupClosed', 'rateLimited']

// Public-domain classics on the cover's shelf. Decorative: the real library is
// whatever the reader adds. x, y in % of the shelf; s scale; r tilt.
const SHELF: { t: string; a: string; c: string; x: string; y: string; s: number; r: string; d: string }[] = [
  { t: 'Dracula', a: 'Bram Stoker', c: '#8a3a1e', x: '24%', y: '30%', s: 1.15, r: '-8deg', d: '-1s' },
  { t: 'Walden', a: 'H. D. Thoreau', c: '#4a4f20', x: '62%', y: '22%', s: 0.9, r: '7deg', d: '-3s' },
  { t: 'Meditations', a: 'Marcus Aurelius', c: '#2f2d2b', x: '84%', y: '58%', s: 1, r: '-5deg', d: '-5s' },
  { t: 'The Time Machine', a: 'H. G. Wells', c: '#24493a', x: '46%', y: '66%', s: 0.95, r: '9deg', d: '-2s' },
  { t: 'Dorian Gray', a: 'Oscar Wilde', c: '#6e1f26', x: '12%', y: '78%', s: 0.8, r: '-12deg', d: '-4s' },
]

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string; mode?: string }>
}) {
  const params = await searchParams
  const t = await getTranslations('auth')
  const returnTo = safeCallbackPath(params.callbackUrl)
  if (await auth()) redirect(returnTo)
  const first = await needsFirstAccount()
  const open = signupOpen()
  const creating = first || (open && params.mode === 'signup')
  const problem = PROBLEMS.includes(params.error ?? '') ? t(`signin.problem.${params.error}`, { min: PASSWORD_MIN }) : null
  const words = first ? 'first' : creating ? 'signup' : 'signin'
  const other = `/signin?${new URLSearchParams({ ...(creating ? {} : { mode: 'signup' }), callbackUrl: returnTo })}`
  return (
    // Two halves: bound cloth with a foil frame and a drifting shelf of
    // classics on one side, the way in on paper on the other. On a phone the
    // cloth shrinks to a header over the form.
    <div className="lp">
      <main className="si">
        <section className="si-art" aria-label={t('signin.about', { name: BRAND.name })}>
          <div className="si-stars" aria-hidden="true" />
          <p className="si-brand">
            <AppIcon size={32} />
            {BRAND.name}
          </p>
          <div className="si-shelf" aria-hidden="true">
            {SHELF.map((b) => (
              <div
                key={b.t}
                className="si-bk"
                style={{ '--c': b.c, '--x': b.x, '--y': b.y, '--s': b.s, '--r': b.r, '--t': '7s', '--dl': b.d } as React.CSSProperties}
              >
                <div className="si-cv">
                  <i />
                  <b>{b.t}</b>
                  <span>{b.a}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="si-say">
            <h1>{t('signin.headline')}</h1>
            <ul>
              <li>{t('signin.points.books')}</li>
              <li>{t('signin.points.narration')}</li>
              <li>{t('signin.points.privacy')}</li>
            </ul>
          </div>
        </section>

        <section className="si-form" aria-labelledby="si-title">
          <ThemeButton className="si-theme" />
          <div className="si-card">
            <h2 id="si-title" className="lp-h2">{t(`signin.${words}.title`)}</h2>
            <p style={{ marginTop: 14 }}>{t(`signin.${words}.intro`)}</p>
            <form action={creating ? signUp : signIn}>
              <input type="hidden" name="callbackUrl" value={returnTo} />
              <label className="si-field">
                <span>{t('signin.email')}</span>
                <input name="email" type="email" required autoComplete="username" maxLength={254} />
              </label>
              <label className="si-field">
                <span>{t('signin.password')}</span>
                <input
                  name="password"
                  type="password"
                  required
                  autoComplete={creating ? 'new-password' : 'current-password'}
                  minLength={creating ? PASSWORD_MIN : undefined}
                  maxLength={PASSWORD_MAX}
                />
                {creating ? <small>{t('signin.passwordHint', { min: PASSWORD_MIN })}</small> : null}
              </label>
              <PendingButton pendingLabel={t('signin.working')} className="lp-btn ink">
                {t(`signin.${words}.submit`)}
              </PendingButton>
            </form>
            {problem ? (
              <p role="alert" className="si-alert">
                {problem}
              </p>
            ) : null}
            {open && !first ? (
              <p className="si-fine">
                <Link href={other}>{t(creating ? 'signin.haveAccount' : 'signin.needAccount')}</Link>
              </p>
            ) : null}
          </div>
        </section>
      </main>
    </div>
  )
}
