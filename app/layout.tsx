import type { Metadata, Viewport } from 'next'
import { Literata, Archivo, Atkinson_Hyperlegible_Next, Source_Serif_4 } from 'next/font/google'
import './globals.css'
import { ClientErrorReporter } from '@/components/ClientErrorReporter'
import { InstallCapture } from '@/components/install/InstallApp'
import { LegalFooter } from '@/components/legal/LegalFooter'
import { SiteFooter } from '@/components/footer/SiteFooter'
import { NavTrail } from '@/components/chrome/NavTrail'
import { FreshOnReturn } from '@/components/chrome/FreshOnReturn'
import { UploadQueueHost } from '@/components/storage/UploadQueueHost'
import { DownloadManagerHost } from '@/components/library/DownloadManagerHost'
import { GlobalPlayer } from '@/components/player/GlobalPlayer'
import { auth } from '@/lib/auth'
import { autoPairFromStorage, resolveTheme, themeFromStorage } from '@/lib/theme'
import { getLogger } from '@/lib/log'
import { unstable_rethrow as rethrow } from 'next/navigation'
import { BRAND } from '@/lib/brand'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'

/*
 * next/font downloads these at BUILD time and serves them from our own
 * origin. That matters here: this deploys to a Raspberry Pi that may have no
 * outbound network at runtime, so a CDN <link> would leave the whole product
 * set in a fallback face.
 */
const literata = Literata({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-literata',
  // The optical-size axis: the same family draws a display cut at heading
  // sizes and a text cut at reading sizes, chosen by the browser from the
  // size alone (font-optical-sizing: auto). One family carries the whole
  // app - see --font-display in globals.css.
  axes: ['opsz'],
})

const archivo = Archivo({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-archivo',
})

/*
 * For readers who choose it. preload: false, so nobody who has not chosen
 * it downloads it. Self-hosted at build time like the others - the Pi may
 * have no outbound network at runtime.
 */
const hyperlegible = Atkinson_Hyperlegible_Next({
  subsets: ['latin'],
  display: 'swap',
  preload: false,
  variable: '--font-hyperlegible',
  // next/font has no fallback metrics for this face (it is newer than its
  // table), so the size-adjusted fallback could not be built and every
  // compile printed "Failed to find font override values". The fallback
  // that matters is the reading face's own chain - Literata, then Georgia -
  // set in lib/reading-settings.ts.
  adjustFontFallback: false,
})

/* For readers who choose it; preload off, like Hyperlegible. */
const sourceSerif = Source_Serif_4({
  subsets: ['latin'],
  display: 'swap',
  preload: false,
  variable: '--font-source-serif',
})

/*
 * Site-wide defaults only. The landing page's marketing copy lives in
 * app/page.tsx: metadata merges shallowly, so anything richer here (an
 * openGraph block, say) would be inherited by /terms, /privacy and /dmca.
 * Pages that set `title: 'Terms'` come out as "Terms · <name>".
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata')
  return {
    metadataBase: new URL(process.env.AUTH_URL ?? 'http://localhost:3000'),
    title: { default: BRAND.name, template: `%s · ${BRAND.name}` },
    description: t('description'),
    // The installed app's name under its icon and its status bar. The icon
    // itself is app/apple-icon.png, which Next links as the apple-touch-icon.
    appleWebApp: { capable: true, title: BRAND.shortName, statusBarStyle: 'default' },
  }
}

/*
 * The browser's own bar - Android's address bar, the installed app's title
 * bar - takes the paper or the ink of the operating system's scheme. It
 * cannot follow the reader's chosen ground (warm, newsprint), which lives in
 * a data attribute rather than a media query.
 */
export const viewport: Viewport = {
  // Without cover, iOS reports every safe-area inset as 0, so nothing
  // floating at the foot of the page could keep clear of the home
  // indicator or Safari's toolbar.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f1ea' },
    { media: '(prefers-color-scheme: dark)', color: '#1c1c1e' },
  ],
}

/*
 * Applied before first paint so a reader who chose ink or warm does not get
 * a flash of paper. Inline because it must run ahead of hydration; it
 * touches only the theme attribute and the `js` class (the landing film's
 * CSS keys off it) and swallows a blocked localStorage
 * (private windows, blocked site data) rather than throwing during head
 * execution. The guard is the toggle's own function, inlined, so the two
 * cannot disagree about which stored values are grounds.
 */
const THEME_INIT = `
try {
  // Marks that scripts run, so the landing film's CSS can hide its no-JS stills.
  document.documentElement.classList.add('js');
  var t = (${themeFromStorage.toString()})(localStorage.getItem('theme'));
  // Auto is retired. A reader who had it on (no explicit ground, perhaps a
  // light/dark pair) is pinned to what the device shows now - their pair's
  // ground if they had one - so nothing changes under them on this visit.
  var p = (${autoPairFromStorage.toString()})(localStorage.getItem('theme-auto'));
  var r = (${resolveTheme.toString()})(t, p, matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = r;
  if (!t) localStorage.setItem('theme', r);
  localStorage.removeItem('theme-auto');
} catch (e) {}
`

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Read the same cheap way app/page.tsx, app/try/page.tsx and TopBand do
  // (`(await auth())?.user`). Honestly: this DOES add a session lookup to
  // every request for /privacy, /terms, /dmca and /signin, which previously
  // did none at all. It costs them nothing in STATIC rendering, though -
  // every regular page in this app already renders dynamically for other
  // reasons (none of them, including those four, come out marked static in
  // `next build`'s route table) - so the only price is the lookup itself,
  // paid on routes that were never candidates for a CDN-cached response
  // anyway. That price is worth it here: the whole point of a queue that
  // survives a closed tab is that closing the ONE tab that happened to
  // mount it must not stop delivery, so it has to run in ANY open tab (the
  // design doc's own words for it: "mounted once from the app layout, so
  // any open tab drains the outbox") - including a tab sitting on /settings
  // or /privacy while another uploads. Mounting only in the book page and
  // the library page (the fallback this task allows) would leave every
  // other open tab unable to pick up the work if that one tab closed.
  // Every page in the app renders through this layout, including /privacy,
  // /terms and /signin - pages a signed-out visitor reaches precisely
  // BECAUSE something (often the database auth() reads sessions from) is
  // down. A session lookup that throws must not 500 those pages too; a
  // reader who cannot sign in still deserves to read the privacy policy.
  // Fails closed like the rest of auth in this app: an outage reads as
  // signed out, never as signed in.
  let signedIn = false
  // R12d: UploadQueueHost needs to know WHICH account it is running for, so
  // it can tell this browser's own outbox entries apart from a different
  // account's left behind by an earlier sign-in - the session is already
  // being read for `signedIn` just below, so this carries the id through
  // the same lookup rather than a second one.
  let userId: string | undefined
  try {
    const session = await auth()
    signedIn = Boolean(session?.user)
    userId = session?.user?.id
  } catch (err) {
    // Next throws its OWN control-flow errors through here too - a static
    // page probing whether it can prerender, via the `headers()` call
    // auth() makes underneath. rethrow() recognises those (and redirect/
    // notFound) and puts them back on the normal path; only a REAL failure
    // (the session store down) reaches the log below.
    rethrow(err)
    getLogger().log({
      level: 'warn',
      event: 'layout.auth.failed',
      err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
    })
  }

  const locale = await getLocale()

  return (
    <html lang={locale} className={`${literata.variable} ${archivo.variable} ${hyperlegible.variable} ${sourceSerif.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      {/* A column at least a screen tall, the page growing to fill it, so the
          legal footer sits at the foot of the screen on a short page (an
          empty shelf, one row of books) rather than halfway up it. */}
      <body className="flex min-h-dvh flex-col bg-ground font-text text-ink antialiased">
        <NextIntlClientProvider>
        <ClientErrorReporter />
        <InstallCapture />
        <NavTrail />
        <FreshOnReturn />
        {signedIn && userId && <UploadQueueHost userId={userId} />}
        {/* Free-book downloads outlive the page that started them, the same way. */}
        {signedIn && userId && <DownloadManagerHost key={`downloads-${userId}`} />}
        <div className="flex-1">{children}</div>
        {/* The transport outlives the page: mounted here so navigation does not
            stop the narration. Signed-in only - there is nothing to carry
            otherwise, and the public sample has a bar of its own. */}
        {signedIn && userId && <GlobalPlayer key={`player-${userId}`} />}
        {/* Signed out (every crawler included) gets the full link graph; a
            reader mid-book keeps the quiet legal row. */}
        {signedIn ? <LegalFooter signedIn /> : <SiteFooter />}
        </NextIntlClientProvider>
      </body>
    </html>
  )
}
