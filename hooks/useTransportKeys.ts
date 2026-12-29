'use client'

import { useEffect, useRef } from 'react'
import { useReaderView } from '@/stores/readerViewStore'

/**
 * The element a keystroke landed on, when there is one.
 *
 * A key pressed with nothing focused targets the document or the window,
 * neither of which is an Element - and reaching for getAttribute on the
 * window throws, which silently killed every shortcut that reached this
 * far.
 */
function elementOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof HTMLElement ? target : null
}

/** True when a keystroke belongs to whatever the reader is typing in. */
function typing(el: HTMLElement | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/**
 * The keys a listener expects to work without reaching for the mouse.
 *
 * Space is the interesting one: the browser already uses it to scroll,
 * and a reading page is a scrolling page. Play/pause wins because this
 * is a player and every player in the world binds it - but only when
 * the reader is not typing, and only when the focus is not on a button
 * that space would otherwise press.
 *
 * Bound on the window rather than a container so it works wherever the
 * focus happens to be, which after scrolling is usually nowhere.
 *
 * `enabled` is false where the keys would be taking something from the page:
 * the transport is on every screen now, and on the shelf or in Settings
 * Space and the arrows are how the page scrolls.
 */
export function useTransportKeys(
  actions: {
    toggle: () => void
    back: () => void
    forward: () => void
    previous: () => void
    next: () => void
  },
  enabled = true,
) {
  // Held in a ref: the caller builds `actions` fresh on every render, and
  // the transport renders on every timeupdate, so depending on it removed
  // and re-added this window listener four times a second.
  const latest = useRef(actions)
  latest.current = actions

  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      const actions = latest.current
      const el = elementOf(e.target)
      if (typing(el)) return
      // A shortcut must never fight a browser one: ⌘←, Ctrl+K and friends
      // belong to the user's browser, not to this page.
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const onControl = el?.tagName === 'BUTTON' || el?.getAttribute('role') === 'slider'

      switch (e.key) {
        case ' ':
          // Not when a button has focus - space is that button's own
          // activation, and stealing it breaks keyboard operation of the
          // very transport this is meant to serve.
          if (onControl) return
          e.preventDefault()
          actions.toggle()
          return
        case 'ArrowLeft':
          if (onControl) return
          // In Pages the plain arrows turn the page (Pages.tsx); Shift+arrow
          // skips a sentence, as the plain arrow does in Scroll.
          if (useReaderView.getState().pages && !e.shiftKey) return
          e.preventDefault()
          actions.back()
          return
        case 'ArrowRight':
          if (onControl) return
          if (useReaderView.getState().pages && !e.shiftKey) return
          e.preventDefault()
          actions.forward()
          return
        case 'j':
        case 'J':
        case ']':
          actions.next()
          return
        case 'k':
        case 'K':
        case '[':
          actions.previous()
          return
        default:
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
