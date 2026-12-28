import { redirect } from 'next/navigation'
import { auth, signIn } from '@/lib/auth'
import { passesTurnstile } from '@/lib/turnstile'
import { signupIsOpen } from '@/lib/auth-allowlist'
import { safeCallbackPath } from '@/lib/nav/sign-in'
import { PendingButton } from '@/components/chrome/PendingButton'
import { TurnstileWidget } from '@/components/chrome/TurnstileWidget'
import { AppIcon } from '@/components/binding/AppIcon'
import Link from 'next/link'
import { getTranslations } from 'next-intl/server'
import { PageShell } from '@/components/site/PageShell'
import { BRAND } from '@/lib/brand'
import { SiteThemeToggle } from '@/components/site/SiteThemeToggle'

/**
 * The first thing a new person sees, and for most of them the only page they
 * will see before deciding whether this is worth signing into. It says what
 * the product does, because "Sign in" alone
 * tells a stranger nothing. No price here: a paywall is planned.
 */
/**
 * What Auth.js puts in ?error= when a sign-in comes back refused, in words.
 * The page used to ignore it, so a refused account landed back on the same
 * button with no sign anything had happened.
 */
function refusal(code: string | undefined): 'turnstile' | 'accessDenied' | 'failed' | null {
  if (!code) return null
  if (code === 'Turnstile') return 'turnstile'
  if (code === 'AccessDenied') return 'accessDenied'
  return 'failed'
}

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
  searchParams: Promise<{ error?: string; callbackUrl?: string }>
}) {
  const params = await searchParams
  const t = await getTranslations('auth')
  const refused = refusal(params.error)
  const problem = refused ? t(`signin.refusal.${refused}`) : null
  // The Store's sign-in prompts send the reader back to the book they were on.
  const returnTo = safeCallbackPath(params.callbackUrl)
  // Already signed in (the landing page is open to everyone, and its "Sign in"
  // lands here): there is nothing to sign in to, so go where they were headed.
  if ((await auth())?.user) redirect(returnTo)
  const turnstileSiteKey = process.env.TURNSTILE_SITE_KEY
  return (
    // Two halves: bound cloth with a foil frame and a drifting shelf of
    // classics on one side, the way in on paper on the other. On a phone the
    // cloth shrinks to a header over the form.
    <PageShell bar={false}>
      <main className="si">
        <section className="si-art" aria-label={t('signin.about', { name: BRAND.name })}>
          <div className="si-stars" aria-hidden="true" />
          <Link href="/" className="si-brand" aria-label={t('signin.home', { name: BRAND.name })}>
            <AppIcon size={32} />
            {BRAND.name}
          </Link>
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
          <SiteThemeToggle className="si-theme" />
          <div className="si-card">
            <h2 id="si-title" className="lp-h2">{t('signin.welcome')}</h2>
            <p style={{ marginTop: 14 }}>
              {t('signin.intro')}
            </p>

            <form
              action={async (formData: FormData) => {
                'use server'
                if (!(await passesTurnstile(formData.get('cf-turnstile-response')))) {
                  redirect(`/signin?error=Turnstile&callbackUrl=${encodeURIComponent(returnTo)}`)
                }
                await signIn('google', { redirectTo: returnTo })
              }}
            >
              {/* The widget fills a hidden cf-turnstile-response field in this
                  form. Rendered only when a site key is set; the secret decides
                  whether the server asks for it (lib/turnstile.ts). */}
              {turnstileSiteKey ? <TurnstileWidget siteKey={turnstileSiteKey} /> : null}
              <PendingButton pendingLabel={t('signin.opening')} className="lp-btn ink">
                {t('signin.continue')}
              </PendingButton>
            </form>
            {problem ? (
              <p role="alert" className="si-alert">
                {problem}
              </p>
            ) : null}

            {/* Sign-up fails closed, so a server nobody set up for strangers
                refuses everyone. Says so, rather than leaving a visitor at a
                button that silently fails. Only when it is true: a server open
                to anyone must not tell visitors it is not. */}
            {signupIsOpen({ ALLOW_PUBLIC_SIGNUP: process.env.ALLOW_PUBLIC_SIGNUP }) ? null : (
              <p className="si-note">
                {t('signin.signupOff')}
              </p>
            )}

            <p className="si-fine">
              {t.rich('signin.fine', {
                terms: (chunks) => <Link href="/terms">{chunks}</Link>,
                privacy: (chunks) => <Link href="/privacy">{chunks}</Link>,
                sample: (chunks) => <Link href="/try">{chunks}</Link>,
              })}
            </p>
          </div>
        </section>
      </main>
    </PageShell>
  )
}
