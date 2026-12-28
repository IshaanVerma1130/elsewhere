'use client'

import { useEffect } from 'react'

/**
 * While a popup is open over the book - the highlight popover, a note, the
 * player's card, the phone's menu - a click on the text only closes it.
 *
 * People close a popup by clicking anywhere else, and on this page
 * "anywhere else" is text that starts the narration from where it is
 * clicked. The popups close themselves on pointer- or mousedown, so by the
 * time the click arrives they are gone and the click read as a request to
 * listen from that spot. So the press is noted while the popup is still
 * there, and the click that follows it is stopped before React sees it.
 *
 * A popup marks itself with `data-dismissable`. Modal sheets need none of
 * this: their backdrop already takes the click.
 */
export function useDismissFirst() {
  useEffect(() => {
    let swallow = false
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null
      swallow =
        document.querySelector('[data-dismissable]') !== null &&
        !target?.closest('[data-dismissable]') &&
        Boolean(target?.closest('#reading-root'))
    }
    const onClick = (e: MouseEvent) => {
      if (!swallow) return
      swallow = false
      if (!(e.target as Element | null)?.closest('#reading-root')) return
      e.stopPropagation()
      e.preventDefault()
    }
    // Capture, on the document: ahead of React's own listener on the root.
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [])
}
