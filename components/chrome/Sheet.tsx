'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'

/**
 * A side sheet on wide screens, a bottom sheet on narrow ones.
 *
 * The native <dialog> with showModal(), because Esc, the focus trap, focus
 * restore and an inert page behind it are all the platform's job - and a
 * hand-built modal gets at least one of them wrong.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  anchor,
  modal = true,
  pinned,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /**
   * The reader's panels: a card floating under the bar's button on md+,
   * on that side of the window, and the usual bottom sheet below md.
   */
  anchor?: 'left' | 'right'
  /**
   * False opens it by its `open` attribute instead of showModal(): not in
   * the top layer, so `position: fixed` resolves against a transformed
   * ancestor (the landing's ReaderStage) rather than the window; focus is
   * not moved and the page around it stays live. For a demo on a page
   * someone is scrolling, never for a panel someone opened.
   */
  modal?: boolean
  /** Stays under the header while the body scrolls: a way in that must not scroll out of sight. */
  pinned?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const downOnBackdrop = useRef(false)
  const titleId = useId()
  const t = useTranslations('chrome')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (!modal) d.toggleAttribute('open', open)
    else if (open && !d.open) d.showModal()
    else if (!open && d.open) d.close()
  }, [open, modal])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-anchor={anchor}
      onClose={onClose}
      // A click on the dialog element itself, not its contents, is a click
      // on the backdrop - but only if it also began there. A text selection
      // dragged from the notes out onto the backdrop fires click on the
      // dialog too, and must not close the sheet under the reader.
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === ref.current
      }}
      onClick={(e) => {
        if (downOnBackdrop.current && e.target === ref.current) onClose()
        downOnBackdrop.current = false
      }}
      // dvh, not vh: iOS Safari's vh is the viewport with its toolbars
      // hidden, which put the header and Close under them.
      // overflow-hidden: the body below is the one scroller. A modal
      // dialog is overflow:auto by default, and on a phone the Audio
      // Studio scrolled twice - the body, and the whole sheet around it,
      // header and all.
      // Its edge, corners and shadow are the one floating surface's, set
      // in globals.css (dialog.sheet) so every panel in the app is the same
      // object: Contents, Notes, Aa, the Studio, the player's card.
      className="sheet fixed m-0 mt-auto max-h-[85dvh] w-full max-w-none overflow-hidden bg-ground p-0 text-ink md:ml-auto md:mt-0 md:w-[26rem]"
    >
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-rule px-5 py-3">
        <h2 id={titleId} className="font-display text-[1.0625rem] font-medium tracking-[-0.005em] text-ink">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('sheet.close')}
          className="grid h-8 w-8 place-items-center rounded-control text-ink-soft transition-colors duration-200 hover:bg-ground-sunk hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
      {pinned ? <div className="shrink-0 px-5 pt-2">{pinned}</div> : null}
      {/* Generous room under the last control, and the device's own safe
          area on top of it: the Studio's delete buttons used to sit flush
          against the bottom edge of the screen, where a thumb cannot land
          and a home indicator sits over them. */}
      {/* relative, so it is the containing block for what is absolutely
          placed inside it - a visually hidden file input, a meter's fill.
          Without it they were placed against the dialog, below the body's
          own scroll, and made the dialog itself 160px too tall. */}
      {/* flex-auto, not flex-1. A dialog is height: fit-content, so the
          sheet is as tall as what is in it, up to 85dvh. flex-1's basis is
          0%, and WebKit - every browser on an iPhone, Chrome included -
          sizes the dialog from the basis, not the content: the phone
          sheet came out 108px tall, a header over two rows of contents.
          A basis of auto is the content in every engine; min-h-0 still
          lets it shrink to fit under the cap and scroll. */}
      <div className="sheet-body relative min-h-0 flex-auto overflow-x-hidden overflow-y-auto overscroll-contain px-5 pb-[calc(3rem+env(safe-area-inset-bottom))] pt-4">
        {children}
      </div>
    </dialog>
  )
}
