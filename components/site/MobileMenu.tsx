'use client'

import Link from 'next/link'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Menu, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import './mobile-menu.css'

export interface MenuLink {
  href: string
  label: string
  /** A plain anchor, not a soft navigation (a page that drops cross-origin isolation, or a section on this one). */
  plain?: boolean
}

/**
 * The public headers' links on a phone.
 *
 * Both headers (the home page's and PageShell's) hide their link row below
 * a breakpoint to fit the brand, the theme switch and "Start free". This is
 * the same list behind one button, so nothing the wide header offers is
 * missing on a phone. `below` is the width the header's own row appears at:
 * from there the button and the panel are not drawn at all, so a menu left
 * open cannot outlive a rotation.
 *
 * Closes on a pick, on Escape (focus returns to the button), and on a press
 * outside it. `children` follow the links: Sign in, which the bar also drops
 * on a phone.
 */
export function MobileMenu({ links, below, children }: { links: MenuLink[]; below: 820 | 1180; children?: ReactNode }) {
  const t = useTranslations('site')
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const onPress = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPress)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPress)
    }
  }, [open])

  const close = () => setOpen(false)

  return (
    <div ref={root} className={`mm mm-${below}`}>
      <button
        ref={button}
        type="button"
        className="mm-btn"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? t('menu.close') : t('menu.open')}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <X aria-hidden /> : <Menu aria-hidden />}
      </button>
      <nav id={panelId} className="mm-panel" aria-label={t('menu.label')} hidden={!open}>
        {links.map((link) =>
          link.plain ? (
            <a key={link.href} href={link.href} className="mm-link" onClick={close}>
              {link.label}
            </a>
          ) : (
            <Link key={link.href} href={link.href} className="mm-link" onClick={close}>
              {link.label}
            </Link>
          ),
        )}
        {children}
      </nav>
    </div>
  )
}
