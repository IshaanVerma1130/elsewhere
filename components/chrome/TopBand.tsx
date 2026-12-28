import Link from 'next/link'
import { HeadBack } from './HeadBack'
import { auth } from '@/lib/auth'
import type { ReactNode } from 'react'
import { ThemeToggle } from './ThemeToggle'
import { SignOutButton } from './SignOutButton'
import { ProfileMenu } from './ProfileMenu'
import { billingConfigured } from '@/lib/billing/config'
import { PublishHeadHeight } from './PublishHeadHeight'
import { InstallApp } from '@/components/install/InstallApp'
import { AppIcon } from '@/components/binding/AppIcon'
import { Wordmark } from '@/components/binding/Wordmark'

export type SeriesColor = 'cut' | 'reading' | 'ready' | 'failed' | 'paused' | 'none'

const SERIES_FILL: Record<SeriesColor, string> = {
  cut: 'bg-cut',
  reading: 'bg-reading',
  ready: 'bg-ready',
  failed: 'bg-failed',
  paused: 'bg-paused',
  none: 'bg-rule-strong',
}

/**
 * The top band of the three-band grid: a running head, in the sense a printed
 * book means it — where you are, on every page, in the same place.
 *
 * The filled series band is not a stripe for decoration. This world is the
 * banded paperback series, where colour owns real surface and codes meaning;
 * a hairline would be the idea quoted rather than used.
 */
export async function TopBand({
  eyebrow,
  title,
  series = 'none',
  chapter,
  chunkRow,
  children,
  home = false,
  back,
  cover,
  wordmark = false,
  wide = false,
}: {
  /** The shelf: the name of the product stands where the way back would. */
  wordmark?: boolean
  /** The shelf and the Store: as wide as their content, which grows with the window. */
  wide?: boolean
  /** Where this page sits — the book's author, the section. Not a kicker. */
  eyebrow?: string
  title: ReactNode
  series?: SeriesColor
  /** The chapter being read. Promised by the running head; a segment number alone names nothing. */
  chapter?: ReactNode
  /** When given, the band carries a line showing where the listener is in the book. */
  chunkRow?: ReactNode
  /** Controls that belong to the whole page, set flush right. */
  children?: ReactNode
  /** The shelf: the top of the app, with nothing further back. */
  home?: boolean
  /**
   * The book page only: always a plain link to the Library, bypassing the
   * trail. Jumping to a chapter or chunk pushes history entries, so the
   * trail's Back stepped through reading positions instead of leaving the
   * book - and left no way back to the shelf at all. See HeadBack.
   */
  back?: 'library'
  /** The book's cover, as an image id, set small beside its title. */
  cover?: string | null
}) {
  const filled = SERIES_FILL[series]
  const user = (await auth())?.user
  const signedIn = Boolean(user)

  return (
    <header data-chrome className="sticky top-0 z-30 border-b border-rule bg-ground">
      <PublishHeadHeight />
      {/* Text passing under the band dissolves into it rather than being
          cut off at a hard edge - the page reads as sliding beneath the
          head, which is what it is doing. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-full h-6 bg-[linear-gradient(to_bottom,var(--ground),transparent)]"
      />
      {/* Tighter on a phone, where the band also carries Contents, Notes,
          Aa, a live run and More beside the title. */}
      <div className={`mx-auto flex items-center gap-2.5 px-5 py-2.5 sm:gap-4 sm:py-3 ${wide ? 'max-w-[96rem] sm:px-10' : 'max-w-5xl sm:px-8'}`}>
        {/* Below sm this is a 32x32 round target, matching Settings - a bare
            h-4 w-4 icon as the whole hit area measured 16px, under the
            24px WCAG 2.5.8 minimum, for the one way back to the shelf.
            From sm up it resets to the original text link. */}
        {/* Back to wherever this tab came from; the Library's own name on
            the shelf itself. See HeadBack. */}
        {wordmark ? (
          <Link
            href="/"
            aria-label={`${title}`}
            className="flex shrink-0 items-center gap-2.5 text-[1.375rem] leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--focus)] sm:text-[1.5rem]"
          >
            {/* On a phone the name is dropped for room: Library, Store and
                Feedback share the row, and the name pushed the account
                bookplate off the edge. The icon is the name there, so it
                grows. The link's aria-label still carries it. */}
            <AppIcon size={36} className="h-9 w-9 sm:h-7 sm:w-7" />
            <span className="hidden sm:inline">
              <Wordmark />
            </span>
          </Link>
        ) : (
          <>
            <HeadBack signedIn={signedIn} home={home} back={back} />
            <span aria-hidden className="h-4 w-px shrink-0 bg-rule" />
          </>
        )}
        {/* The book the shelf showed, carried into the head so arriving
            here looks like opening it. Button height, so the band does
            not grow; from sm up, because on a phone the title is already
            down to a few characters. Decorative - the title beside it is
            the name. */}
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/images/${cover}`}
            alt=""
            decoding="async"
            className="hidden h-8 w-[22px] shrink-0 rounded-cover border border-rule bg-ground-sunk object-cover sm:block"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          {/* The page's heading, for assistive tech and for the outline -
              styled as the running head it is. */}
          <h1 className={wordmark ? 'sr-only' : 'truncate font-text text-[0.9375rem] font-semibold leading-tight text-ink'}>{title}</h1>
          {eyebrow ? (
            <p className="truncate font-text text-[0.8125rem] leading-tight text-ink-soft">{eyebrow}</p>
          ) : null}
        </div>
        {/* Page controls first, then the account. Rendered here rather than
            passed in by each page so there is no page that can forget the
            way out - and decided from the SESSION rather than a prop, so no
            page can offer it to someone who is not signed in. /try did: a
            stranger's first impression of the product included a way to
            sign out of an account they do not have. */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {children}
          {/* The account's menu is the only way to Settings, the reading
              ground and Sign out. /settings held the Gemini key field, the
              data export and account deletion for months with nothing
              anywhere linking to it - reachable only by typing the URL,
              which is why user_settings had no rows. Gated on the session
              because the page requires one.

              One 32px bookplate at every width: at 375px the band also
              carries Contents, Notes and Generate, and five 32px circles
              beside them had left the book's title a few characters wide. */}
          {user ? (
            <>
              <div className="hidden items-center md:flex">
                <InstallApp variant="icon" />
              </div>
              <ProfileMenu
                user={{ id: user.id, name: user.name ?? null, email: user.email ?? '' }}
                billing={billingConfigured()}
                install={<InstallApp variant="row" />}
                signOut={<SignOutButton row />}
              />
            </>
          ) : (
            // Signed out, the ground is the only control - a menu of one
            // would be a click for nothing.
            <ThemeToggle />
          )}
        </div>
      </div>

      {/* The band proper: filled, carrying the chapter and the reading-position line. */}
      {chapter || chunkRow ? (
        <div className={`m-print ${filled} transition-colors duration-500`}>
          <div className="mx-auto flex max-w-5xl items-center gap-4 px-5 py-1.5 sm:px-8">
            {chapter ? (
              // Capped, not shrink-0: a long chapter title used to push the
              // reading-position line beside it down to nothing on a phone.
              <p className="min-w-0 max-w-[45%] truncate font-text text-[13px] font-semibold text-on-series">
                {chapter}
              </p>
            ) : null}
            {chunkRow ? <div className="min-w-0 flex-1">{chunkRow}</div> : null}
          </div>
        </div>
      ) : (
        <div className={`m-print h-[3px] w-full ${filled}`} />
      )}
    </header>
  )
}
