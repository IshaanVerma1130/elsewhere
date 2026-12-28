'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ComponentProps, MouseEvent } from 'react'

/** The book page's frame carries this name too (BookFrame below). */
export const OPENING_BOOK = 'opening-book'
/** The shelf's head while a book opens: see globals.css. */
const SHELF_HEAD = 'shelf-head'

/**
 * A link to a book that, where the browser can, grows the cover into the
 * page: the cover (the element marked `data-cover` inside) and the book
 * page's frame share a view-transition name, so the browser morphs one
 * into the other. Under reduced motion, without the API, or with a
 * modifier key (a new tab), it is an ordinary link.
 */
export function OpenBook({ href, children, onClick, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter()

  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    const doc = document as Document & {
      startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void>; ready: Promise<void> }
    }
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ||
      !doc.startViewTransition ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }
    const cover = e.currentTarget.querySelector<HTMLElement>('[data-cover]')
    if (!cover) return
    e.preventDefault()

    cover.style.viewTransitionName = OPENING_BOOK
    // The shelf's sticky head, lifted out of the page's snapshot into its own
    // layer that only fades. Left in the snapshot, Safari drew it where its
    // stuck offset put it - across the middle of the cover and the title.
    const head = document.querySelector<HTMLElement>('header[data-chrome]')
    if (head) head.style.viewTransitionName = SHELF_HEAD
    document.documentElement.dataset.openingBook = ''
    const transition = doc.startViewTransition(
      () =>
        new Promise<void>((resolve) => {
          router.push(href)
          // The update is done when the book's frame is in the page - the
          // book's loading skeleton has one, so on a slow connection the
          // flight starts as soon as Next shows it, instead of holding the
          // shelf frozen until the whole book arrives. Watched
          // with an observer and a timer, never requestAnimationFrame: the
          // browser holds rendering while the transition captures, so a frame
          // callback would not run until Chrome gave up on the whole thing.
          // A slow page is not waited on past the cap: the shelf simply fades,
          // and the book arrives as any navigation would.
          const done = () => {
            observer.disconnect()
            clearTimeout(cap)
            resolve()
          }
          const observer = new MutationObserver(() => {
            if (document.querySelector('[data-book-frame]')) done()
          })
          observer.observe(document.body, { childList: true, subtree: true })
          const cap = setTimeout(done, 2500)
        }),
    )
    // A transition the browser abandons still navigated; it only skipped the animation.
    transition.ready.catch(() => {})
    transition.finished
      .catch(() => {})
      .finally(() => {
        delete document.documentElement.dataset.openingBook
        cover.style.viewTransitionName = ''
        if (head) head.style.viewTransitionName = ''
      })
  }

  return (
    <Link href={href} onClick={open} {...rest}>
      {children}
    </Link>
  )
}

/**
 * What a cover from the shelf flies into: a cover-shaped box larger than
 * the window, centred, so the book comes toward the reader and fades as the
 * text fades in behind it. Cover-shaped, not the window's shape: growing
 * into the whole window stretched the cover's picture out of proportion on
 * the way. Empty and inert; it exists to carry the name. On the book page
 * and its loading skeleton both, so whichever is in the page first lands it.
 */
export function BookFrame() {
  return (
    <div
      aria-hidden
      data-book-frame
      className="pointer-events-none fixed left-1/2 top-1/2 aspect-[2/3] h-[125vh] -translate-x-1/2 -translate-y-1/2 [view-transition-name:opening-book]"
    />
  )
}
