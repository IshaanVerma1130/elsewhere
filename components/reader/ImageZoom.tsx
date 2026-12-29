'use client'

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslations } from 'next-intl'
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'

/** Smaller than this on the page, a picture is an ornament, not a figure. */
const MIN_SIDE = 64
const MAX_SCALE = 5
const STEP = 1.5

type Box = { left: number; top: number; width: number; height: number }

/**
 * Every picture in the reading column zooms where it stands.
 *
 * The book's own element is never wrapped or resized: a viewport is laid
 * exactly over it, holding a copy of the picture that scales and pans
 * inside the picture's own box, and the original is hidden underneath
 * while zoomed. Nothing around it reflows; the text keeps its place.
 *
 * Controls sit inside the picture's bottom-right corner, stacked - zoom
 * in, zoom out, reset - shown on hover and focus, on a tap on touch
 * screens, and for as long as the picture is zoomed. Zoomed, a drag pans
 * and two fingers pinch.
 */
export function ImageZoom({ root }: { root: { current: HTMLElement | null } }) {
  const t = useTranslations('reader')
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [shown, setShown] = useState(false)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ dist: number; scale: number } | null>(null)
  const overlay = useRef<HTMLDivElement | null>(null)
  const zoomed = scale > 1

  const measure = useCallback((el: HTMLImageElement) => {
    const host = root.current
    if (!host) return null
    const r = el.getBoundingClientRect()
    const h = host.getBoundingClientRect()
    return { left: r.left - h.left, top: r.top - h.top, width: r.width, height: r.height }
  }, [root])

  const reset = useCallback(() => {
    setScale(1)
    setPan({ x: 0, y: 0 })
    if (img) img.style.visibility = ''
  }, [img])

  // A picture under the pointer (or tapped) takes the controls, unless
  // another is zoomed: that one keeps them until it is reset.
  useEffect(() => {
    const host = root.current
    if (!host) return
    const over = (e: PointerEvent) => {
      const t = e.target
      if (!(t instanceof HTMLImageElement) || zoomed) return
      const b = measure(t)
      if (!b || b.width < MIN_SIDE || b.height < MIN_SIDE) return
      setImg(t)
      setBox(b)
      setShown(true)
    }
    // A mouse leaving the picture (and not for its controls) hides them; a
    // touch keeps them until the next touch somewhere else.
    const out = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !(e.target instanceof HTMLImageElement)) return
      if (overlay.current && e.relatedTarget instanceof Node && overlay.current.contains(e.relatedTarget)) return
      setShown(false)
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return
      const t = e.target as Node
      if (!(t instanceof HTMLImageElement) && !overlay.current?.contains(t)) setShown(false)
    }
    host.addEventListener('pointerover', over)
    host.addEventListener('pointerout', out)
    document.addEventListener('pointerdown', down)
    return () => {
      host.removeEventListener('pointerover', over)
      host.removeEventListener('pointerout', out)
      document.removeEventListener('pointerdown', down)
    }
  }, [root, zoomed, measure])

  // The last place a mouse was. Turning a page slides the chapter under it
  // with a transform, which fires no pointer event of its own: a picture can
  // leave the pointer (or arrive under it) without the page being told.
  const mouse = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      mouse.current = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null
    }
    document.addEventListener('pointermove', move, { passive: true })
    return () => document.removeEventListener('pointermove', move)
  }, [])

  // While the page moves, hold the controls to whatever is under the mouse
  // and keep them on their picture, frame by frame. Read through a ref so a
  // new picture taking the controls mid-turn does not restart the watch.
  const latest = useRef({ img, zoomed })
  latest.current = { img, zoomed }
  useEffect(() => {
    const host = root.current
    if (!host) return
    let frame = 0
    let until = 0
    const settle = () => {
      const { img, zoomed } = latest.current
      const p = mouse.current
      if (img && zoomed) {
        setBox(measure(img))
      } else if (p) {
        const hit = document.elementFromPoint(p.x, p.y)
        if (hit instanceof HTMLImageElement && hit !== img) {
          const b = measure(hit)
          if (b && b.width >= MIN_SIDE && b.height >= MIN_SIDE) {
            setImg(hit)
            setBox(b)
            setShown(true)
          }
        } else if (img) {
          setBox(measure(img))
          if (hit !== img && !overlay.current?.contains(hit)) setShown(false)
        }
      } else if (img) {
        setBox(measure(img))
      }
      frame = performance.now() < until ? requestAnimationFrame(settle) : 0
    }
    const observer = new MutationObserver((records) => {
      // The page turning writes --pages-x on the article and moves
      // data-current between chapters; nothing else here matters.
      const turned = records.some(
        (r) => r.target === host || (r.target instanceof HTMLElement && r.target.hasAttribute('data-chapter-id')),
      )
      if (!turned) return
      until = performance.now() + 700
      if (!frame) frame = requestAnimationFrame(settle)
    })
    observer.observe(host, { attributes: true, subtree: true, attributeFilter: ['style', 'data-turn', 'data-current'] })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [root, measure])

  // Reflow (type size, width) moves the picture; the viewport follows.
  useEffect(() => {
    if (!img) return
    const follow = () => setBox(measure(img))
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow)
    observer?.observe(img)
    if (root.current) observer?.observe(root.current)
    return () => observer?.disconnect()
  }, [img, root, measure])

  useEffect(() => {
    if (!zoomed) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') reset()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [zoomed, reset])

  const clampPan = (p: { x: number; y: number }, s: number) => {
    if (!box) return p
    const mx = ((s - 1) * box.width) / 2
    const my = ((s - 1) * box.height) / 2
    return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) }
  }

  const zoomTo = (s: number) => {
    const next = Math.max(1, Math.min(MAX_SCALE, s))
    if (next <= 1.001) return reset()
    if (img) img.style.visibility = 'hidden'
    setScale(next)
    setPan((p) => clampPan(p, next))
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      gesture.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale }
    }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(e.pointerId)
    if (!last) return
    const now = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, now)
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()]
      zoomTo((gesture.current.scale * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, gesture.current.dist))
      return
    }
    if (zoomed) setPan((p) => clampPan({ x: p.x + now.x - last.x, y: p.y + now.y - last.y }, scale))
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) gesture.current = null
  }

  if (!img || !box) return null
  const visible = shown || zoomed
  return (
    <div
      ref={overlay}
      data-image-zoom=""
      data-chrome
      // Over the picture, exactly its size. Unzoomed it lets the pointer
      // through to the picture except over the controls.
      className={`absolute z-10 overflow-hidden rounded-control ${zoomed ? 'cursor-grab touch-none active:cursor-grabbing' : 'pointer-events-none'}`}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      onPointerDown={zoomed ? onPointerDown : undefined}
      onPointerMove={zoomed ? onPointerMove : undefined}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {zoomed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={img.currentSrc || img.src}
          alt=""
          draggable={false}
          className="pointer-events-none h-full w-full select-none object-contain"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
        />
      ) : null}
      <div
        className={`pointer-events-auto absolute bottom-2 right-2 flex flex-col gap-1.5 transition-opacity duration-200 ease-[var(--ease-out)] focus-within:opacity-100 ${visible ? 'opacity-100' : 'opacity-0'}`}
        onPointerEnter={() => setShown(true)}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch' && e.relatedTarget !== img) setShown(false)
        }}
      >
        <ZoomButton label={t('imageZoom.in')} onClick={() => zoomTo(scale * STEP)} disabled={scale >= MAX_SCALE}>
          <ZoomIn aria-hidden className="h-4 w-4" />
        </ZoomButton>
        <ZoomButton label={t('imageZoom.out')} onClick={() => zoomTo(scale / STEP)} disabled={!zoomed}>
          <ZoomOut aria-hidden className="h-4 w-4" />
        </ZoomButton>
        <ZoomButton label={t('imageZoom.reset')} onClick={reset} disabled={!zoomed}>
          <RotateCcw aria-hidden className="h-4 w-4" />
        </ZoomButton>
      </div>
    </div>
  )
}

function ZoomButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string
  onClick: () => void
  disabled: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="press grid h-8 w-8 place-items-center rounded-control border border-rule bg-ground text-ink shadow-float hover:bg-ground-sunk focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] disabled:text-ink-faint disabled:shadow-none"
    >
      {children}
    </button>
  )
}
