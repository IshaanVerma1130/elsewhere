import { held, roll, type Pt, type Rect } from './page-fold'
import { mirror } from './paint'

/** A page as the turn draws it: a chapter laid out as the reader has it, cut to `rect`. */
export interface Leaf {
  section: HTMLElement
  /** `--pages-x` of the real article at the spread this page belongs to. */
  x: number
  rect: Rect
}

export interface TurnSpec {
  /** The page that folds. */
  leaf: Leaf
  /** A page that stays put beneath it until the turn lands (the other half of a spread). */
  stay?: Leaf
  /** The finger where the leaf lies flat. */
  rest: Pt
  /** The finger where the leaf is folded clean away. */
  away: Pt
  /** The leaf starts flat (a page being taken) or folded away (a page being laid back). */
  startsFlat: boolean
  /** The part of the page on the screen: the binding's reach, which the page itself (taller than the screen) overruns. */
  screen: Rect
  /** The real article, whose frame (its classes and type settings) the copies take. */
  frame: HTMLElement
  /** `data-pages-layout` of the real article, so the copies lay out the same. */
  layout: string | null
  /**
   * Called once the copies can be seen (their pictures are drawn), or at the
   * latest as the turn lands: the real page may change beneath them now.
   */
  onReady?: () => void
  /** Called once the turn has landed, with whether it went through. */
  onLand: (completed: boolean) => void
}

export interface PageTurn {
  /** The finger is at `f`. */
  drag: (f: Pt) => void
  /** Lets go: carries the leaf to where it was heading, or back. */
  release: (complete: boolean, velocity?: Pt) => void
  /** How far the turn has gone, 0 (as it began) to 1 (done). */
  progress: () => number
  /** Lands the turn at once, as it was heading. */
  settle: () => void
  /** Removes everything without landing: the reader is leaving. */
  abort: () => void
}

const NS = 'page-turn'
const div = (cls: string, parent?: Element) => {
  const d = document.createElement('div')
  d.className = cls
  parent?.append(d)
  return d
}
/**
 * How much of the page's bend is drawn: 1 rolls it over a cylinder, 0 folds
 * it along a plain crease. At 0 only the part lying back is a slice.
 */
const ROLL = 0
const poly = (p: Pt[]) => (p.length < 3 ? 'polygon(0 0, 0 0, 0 0)' : `polygon(${p.map((a) => `${a.x}px ${a.y}px`).join(',')})`)

/** Whether a CSS colour, in whatever notation, is a dark one: the canvas reads it back as pixels. */
function isDark(color: string): boolean {
  try {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    return r + g + b < 384
  } catch {
    return false
  }
}

/** A copy of the chapter at one spread, in a copy of the article's own frame so it is set exactly as the real one is. */
function copyOf(frame: HTMLElement, leaf: Leaf, layout: string | null, parent: Element): () => void {
  const box = frame.cloneNode(false) as HTMLElement
  box.removeAttribute('id')
  box.removeAttribute('data-turn')
  box.setAttribute('data-pages', '')
  if (layout) box.setAttribute('data-pages-layout', layout)
  box.style.setProperty('--pages-x', `${leaf.x}px`)
  parent.append(box)
  const copy = leaf.section.cloneNode(true) as HTMLElement
  // The copy must not answer the document's lookups for the real passage.
  copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
  copy.querySelectorAll('[data-chunk-index]').forEach((n) => n.removeAttribute('data-chunk-index'))
  copy.removeAttribute('id')
  // A clone's picture has no size until it has loaded - and the pages after
  // it close up to fill the gap, so the copy would be cut into pages
  // differently from the page it stands for. Each takes its original's size.
  const twins = copy.querySelectorAll('img')
  leaf.section.querySelectorAll('img').forEach((img, i) => {
    const { width, height } = img.getBoundingClientRect()
    if (width > 0 && height > 0 && twins[i]) {
      twins[i].style.width = `${width}px`
      twins[i].style.height = `${height}px`
    }
  })
  box.append(copy)
  return mirror(leaf.section, copy)
}

/**
 * A page turned like a book's, following the finger. The page lifts along
 * a bend of real radius: slices of it, narrowed by how far round the bend
 * they have gone, rise, turn over the top and lie back on the flat part
 * showing their back - the page's own text, mirrored and faint, as thin
 * paper does. Clip paths and matrices only; the copies are laid out once.
 */
export function pageTurn(spec: TurnSpec): PageTurn {
  const wrap = div(NS)
  wrap.setAttribute('aria-hidden', 'true')
  wrap.inert = true
  // The marks and narration painted over the page, painted over its copies too.
  const unpaint: (() => void)[] = []
  const r = spec.leaf.rect
  const rim = (rect: Rect): Pt[] => [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom },
  ]

  if (spec.stay) {
    const stay = div(`${NS}__layer`, wrap)
    stay.style.clipPath = poly(rim(spec.stay.rect))
    unpaint.push(copyOf(spec.frame, spec.stay, spec.layout, stay))
  }
  // Clear: the page it falls on is the real one beneath.
  const cast = div(`${NS}__layer ${NS}__clear`, wrap)
  const shadow = div(`${NS}__strip ${NS}__cast`, cast)
  const flat = div(`${NS}__layer`, wrap)
  unpaint.push(copyOf(spec.frame, spec.leaf, spec.layout, flat))
  // Front slices (still the page's face), then the back's.
  const sheet = div(`${NS}__sheet`, wrap)
  // The part lying back is drawn first, so its shadow falls under the bend it joins
  // and not across it; slices are kept in order of their place along the page.
  const made = (ROLL ? [4, 0, 1, 2, 3] : [4]).map((i) => {
    // Cut where it is drawn, by a box that does not move: a clip on the
    // element being transformed misdraws in Safari.
    // The page lying back throws a shadow round its own outline, whatever shape the corner is.
    const drop = i === 4 ? div(`${NS}__layer ${NS}__clear ${NS}__drop`, sheet) : sheet
    const cut = div(`${NS}__layer ${NS}__clear`, drop)
    const layer = div(`${NS}__layer ${NS}__slice${i >= 1 ? ` ${NS}__back` : ''}`, cut)
    const ink = div(`${NS}__ink`, layer)
    unpaint.push(copyOf(spec.frame, spec.leaf, spec.layout, ink))
    return { cut, layer, drop: i === 4 ? drop : null, i }
  })
  // Beside the real article, so nothing about the copies differs from it.
  ;(document.getElementById('reading-root') ?? document.body).append(wrap)
  // Dark or light decides which way the edge shadows are drawn.
  wrap.setAttribute('data-tone', isDark(getComputedStyle(flat).backgroundColor) ? 'dark' : 'light')

  // The page is bound along the edge the finger is heading for.
  const x = spec.away.x < spec.rest.x ? r.left : r.right
  const binding = [
    { x, y: spec.screen.top },
    { x, y: spec.screen.bottom },
  ]
  const bend = Math.min(48, Math.max(22, (r.right - r.left) * 0.09))
  const span = Math.hypot(spec.away.x - spec.rest.x, spec.away.y - spec.rest.y) || 1
  // The bend tightens to a crease as the page goes, so it leaves clean (and
  // linearly, so the spine always leaves room for it until the very end).
  // And it grows from nothing as the page leaves flat, so a page let go
  // after a small turn runs the same way back with no jump at either end.
  const radius = (over: number, away: number) => ROLL * bend * Math.max(0, 1 - over) * Math.min(1, away / 40)

  let finger = spec.startsFlat ? spec.rest : spec.away
  const render = () => {
    const f = held(binding, spec.rest, finger, radius, span)
    const away = Math.hypot(f.x - spec.rest.x, f.y - spec.rest.y)
    const p = roll(r, spec.rest, f, radius(Math.min(1, away / span), away))
    flat.style.clipPath = poly(p.flat)
    cast.style.clipPath = poly(p.bare)
    // The shadow thins with the lift at either end, so none is left to vanish.
    cast.style.opacity = String(Math.max(0, Math.min(1, away / (bend * 2), (span - away) / (bend * 2))))
    shadow.style.transform = `translate(${p.edge.x}px, ${p.edge.y}px) rotate(${Math.atan2(p.off.y, p.off.x)}rad)`
    const lift = Math.min(1, away / (bend * 2), (span - away) / (bend * 2))
    made.forEach(({ cut, layer, drop, i }) => {
      drop?.style.setProperty('--lift', String(lift))
      const b = p.bands[i]
      // Not drawn at all, rather than hidden with last frame's clip still on it.
      cut.style.display = b ? '' : 'none'
      if (!b) return
      const [ma, mb, mc, md, me, mf] = b.matrix
      cut.style.clipPath = poly(b.poly.map((q) => ({ x: ma * q.x + mc * q.y + me, y: mb * q.x + md * q.y + mf })))
      layer.style.transform = `matrix(${b.matrix.join(',')})`
    })
  }
  render()

  const progress = () => {
    const away = Math.hypot(finger.x - spec.rest.x, finger.y - spec.rest.y) / span
    return Math.min(1, spec.startsFlat ? away : 1 - away)
  }

  let frame = 0
  let running = false
  let catching = false
  let last = performance.now()
  let aim = finger
  let landed = false
  let heading = false

  // The copies cover the real page at once, but a clone of a lazy,
  // asynchronously decoded picture paints nothing until it has loaded and
  // decoded: for a frame the page lost its pictures. So the copies wait,
  // unseen over a page that has not changed, until the pictures on the
  // screen are ready (and do not wait at all where there are none).
  let shown = false
  const reveal = () => {
    if (shown || landed) return
    shown = true
    wrap.style.visibility = ''
    spec.onReady?.()
  }
  const visible = [...wrap.querySelectorAll('img')].filter((i) => {
    const b = i.getBoundingClientRect()
    return b.right > 0 && b.left < window.innerWidth && b.bottom > 0 && b.top < window.innerHeight
  })
  if (visible.length === 0) reveal()
  else {
    visible.forEach((i) => {
      i.loading = 'eager'
      i.decoding = 'sync'
    })
    wrap.style.visibility = 'hidden'
    const decoded = Promise.all(visible.map((i) => i.decode().catch(() => undefined)))
    // A picture that never loads must not hold the turn.
    void Promise.race([decoded, new Promise((r) => setTimeout(r, 250))]).then(reveal)
  }

  const land = (completed: boolean) => {
    if (landed) return
    if (!shown) {
      shown = true
      spec.onReady?.()
    }
    landed = true
    cancelAnimationFrame(frame)
    wrap.remove()
    unpaint.forEach((u) => u())
    spec.onLand(completed)
  }
  /**
   * Moves the drawn finger towards the real one. Sideways it is exact, but for
   * laying the copies out: that takes a moment, the finger has moved on by
   * then, and the page runs after it rather than appearing under it. Up and
   * down it is always eased, because that is what swings the fold's angle: a
   * stray reading from the screen (they come, on a slow tablet) then moves
   * the crease a little, not across the whole page for a frame.
   */
  const advance = (dt: number) => {
    last = performance.now()
    const gx = aim.x - finger.x
    if (Math.abs(gx) > 24) catching = true
    let x = aim.x
    if (catching) {
      x = finger.x + gx * (1 - Math.exp(-dt / 40))
      if (Math.abs(aim.x - x) < 0.5) {
        x = aim.x
        catching = false
      }
    }
    let y = finger.y + (aim.y - finger.y) * (1 - Math.exp(-dt / 60))
    if (Math.abs(aim.y - y) < 0.5) y = aim.y
    finger = { x, y }
  }
  const chase = (now: number) => {
    advance(Math.min(50, now - last))
    render()
    if (finger.x === aim.x && finger.y === aim.y) running = false
    else frame = requestAnimationFrame(chase)
  }

  /** Where the finger rests when the turn has gone through, or has not. */
  const end = (complete: boolean) => (complete === spec.startsFlat ? spec.away : spec.rest)

  /**
   * Carries the page home on a critically damped spring that starts at the
   * speed the finger let go with: it never snaps, never rings, and a page
   * flicked on goes on and settles.
   */
  const release = (complete: boolean, v: Pt = { x: 0, y: 0 }) => {
    if (landed) return
    heading = complete
    running = false
    cancelAnimationFrame(frame)
    // From where the page is drawn, not where the finger got to.
    const from = held(binding, spec.rest, finger, radius, span)
    const to = end(complete)
    const dx = to.x - from.x
    const dy = to.y - from.y
    const dist = Math.hypot(dx, dy)
    if (dist < 0.5) return land(complete)
    const w = 0.014
    const b = w - Math.max(-0.01, Math.min(0.05, (v.x * dx + v.y * dy) / (dist * dist)))
    const t0 = performance.now()
    const step = (now: number) => {
      const t = now - t0
      const s = Math.max(-0.4, Math.min(1, 1 - (1 + b * t) * Math.exp(-w * t)))
      finger = { x: from.x + dx * s, y: from.y + dy * s }
      render()
      const shown = held(binding, spec.rest, finger, radius, span)
      if (t > 80 && Math.hypot(shown.x - to.x, shown.y - to.y) < 0.5) land(complete)
      else if (t > 1400) land(complete)
      else frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  return {
    drag: (f) => {
      if (landed) return
      aim = f
      advance(Math.min(50, performance.now() - last))
      render()
      if (!running && (finger.x !== aim.x || finger.y !== aim.y)) {
        running = true
        frame = requestAnimationFrame(chase)
      }
    },
    release,
    progress,
    settle: () => land(heading),
    abort: () => {
      landed = true
      cancelAnimationFrame(frame)
      wrap.remove()
      unpaint.forEach((u) => u())
    },
  }
}
