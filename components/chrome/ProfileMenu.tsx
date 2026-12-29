'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Languages, Settings, UserRound } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Bookplate } from '@/components/account/Bookplate'
import { usePresence } from '@/hooks/usePresence'
import { MENU_ROW } from './menu-row'
import { LanguageSwitcher } from './LanguageSwitcher'
import { ThemeToggle } from './ThemeToggle'

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/**
 * The account's menu, opened from the bookplate at the right end of the
 * running head: who is signed in, and the session's own rows (Account, Settings,
 * the reading ground, Sign out).
 *
 * A disclosure, not an ARIA menu: the rows are ordinary
 * links and buttons reached with Tab, so `role="menu"` would promise arrow
 * keys it does not need. Escape and a press outside close it, and Escape
 * hands focus back to the avatar.
 *
 * Sign out and Install arrive as slots because Sign out is a server
 * component (its form posts a server action), which a client component
 * cannot import.
 */
export function ProfileMenu({
  user,
  install,
  signOut,
}: {
  user: { id: string; name: string | null; email: string }
  /** The phone's "Install app" row; from md up the band carries it as an icon. */
  install?: ReactNode
  signOut: ReactNode
}) {
  const t = useTranslations('chrome')
  const [open, setOpen] = useState(false)
  const panel = usePresence<HTMLDivElement>(open)
  const id = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Sign out's confirmation answers its own Escape by closing itself
      // and giving focus back to its row; closing the menu too would
      // unmount that row and drop focus on the body.
      if ((e.target as Element | null)?.closest?.('dialog[open]')) return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const label = user.name?.trim() || user.email

  return (
    <div
      ref={wrap}
      className="relative"
      // Tabbing past the last row leaves the menu open over the page the
      // focus has gone on into. relatedTarget is where focus is going; null
      // (the window, a click on bare page) is the pointer handler's.
      onBlur={(e) => {
        if (open && e.relatedTarget && !wrap.current?.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={t('profileMenu.account')}
        // The tip would sit on top of the panel it is describing.
        data-tip={open ? undefined : t('profileMenu.account')}
        data-tip-align="end"
        data-tour="account"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`press grid place-items-center ${FOCUS} aria-expanded:outline aria-expanded:outline-2 aria-expanded:outline-offset-2 aria-expanded:outline-ink`}
      >
        <Bookplate userId={user.id} name={user.name} email={user.email} size={32} />
      </button>
      {panel.mounted ? (
        <div
          ref={panel.ref}
          id={id}
          // Following a link navigates away. The ground stays open: it is a
          // choice you want to see land.
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('a')) setOpen(false)
          }}
          className="m-pop absolute right-0 top-full z-40 mt-2 flex max-h-[calc(100dvh-4.5rem)] w-[min(17.5rem,calc(100vw-2.5rem))] flex-col overflow-y-auto rounded-float border border-rule bg-ground p-1.5 shadow-float"
        >
          <Link
            href="/account"
            className={`flex items-center gap-2.5 rounded-control border-b border-rule p-2.5 transition-colors duration-150 hover:bg-ground-sunk active:bg-ground-active ${FOCUS}`}
          >
            <Bookplate userId={user.id} name={user.name} email={user.email} size={44} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-text text-[0.9375rem] font-semibold leading-tight text-ink">{label}</p>
              {label !== user.email ? (
                <p className="truncate font-text text-[0.8125rem] leading-tight text-ink-soft">{user.email}</p>
              ) : null}
            </div>
          </Link>

          <div className="flex flex-col gap-0.5 pt-1">
            <Link href="/account" className={MENU_ROW}>
              <UserRound aria-hidden className="h-4 w-4" />
              {t('profileMenu.account')}
            </Link>
            <Link href="/settings" className={MENU_ROW}>
              <Settings aria-hidden className="h-4 w-4" />
              {t('profileMenu.settings')}
            </Link>
            {install ? <div className="contents md:hidden">{install}</div> : null}
            <div className="flex min-h-10 items-center justify-between gap-3 px-2.5 py-1">
              <span className="flex items-center gap-2.5 font-text text-[0.9375rem] text-ink">
                <Languages aria-hidden className="h-4 w-4" />
                {t('language.label')}
              </span>
              <LanguageSwitcher side="down" align="end" />
            </div>
            <ThemeToggle labelled />
            {signOut}
          </div>
        </div>
      ) : null}
    </div>
  )
}
