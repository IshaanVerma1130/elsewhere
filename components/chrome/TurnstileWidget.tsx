'use client'

import { useEffect, useRef } from 'react'
import Script from 'next/script'

type Turnstile = {
  render: (el: HTMLElement, options: { sitekey: string }) => string
  remove: (id: string) => void
}

/**
 * The Turnstile widget, rendered by hand.
 *
 * The script's own implicit mode scans the page once, when it loads. A failed
 * check redirects back to /signin without a page load, so the new page's
 * widget was never scanned and the reader was left with no way to retry.
 * `onReady` runs on every mount, loaded already or not, so the widget is
 * drawn each time this one appears. Turnstile adds its response field to the
 * form this sits in.
 */
export function TurnstileWidget({ siteKey }: { siteKey: string }) {
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | undefined>(undefined)

  // Draws only into an empty box: the redirect keeps this component mounted
  // but clears what Turnstile put in the box, so "have I drawn?" has to be
  // answered by looking at the box, not by remembering.
  const draw = () => {
    const turnstile = (window as unknown as { turnstile?: Turnstile }).turnstile
    if (!box.current || !turnstile || box.current.childElementCount > 0) return
    if (widget.current !== undefined) turnstile.remove(widget.current)
    widget.current = turnstile.render(box.current, { sitekey: siteKey })
  }

  // After every render, so a redirect that empties the box is repaired.
  useEffect(draw)

  useEffect(
    () => () => {
      const turnstile = (window as unknown as { turnstile?: Turnstile }).turnstile
      if (widget.current !== undefined) turnstile?.remove(widget.current)
      widget.current = undefined
    },
    [],
  )

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={draw}
      />
      <div ref={box} className="mb-4 flex justify-center" />
    </>
  )
}
