export type Pt = { x: number; y: number }
export type Rect = { left: number; top: number; right: number; bottom: number }

const corners = (r: Rect): Pt[] => [
  { x: r.left, y: r.top },
  { x: r.right, y: r.top },
  { x: r.right, y: r.bottom },
  { x: r.left, y: r.bottom },
]

/** The polygon's part on the side of the line where `sign * distance >= 0`. */
function cut(poly: Pt[], m: Pt, n: Pt, sign: 1 | -1): Pt[] {
  const d = (p: Pt) => sign * ((p.x - m.x) * n.x + (p.y - m.y) * n.y)
  const out: Pt[] = []
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]
    const da = d(a)
    const db = d(b)
    if (da >= 0) out.push(a)
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db)
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
  })
  return out
}

/**
 * The finger's nearest place that keeps the page bound at its spine: a
 * corner stays flat exactly when it is nearer the finger than the grabbed
 * point, so the crease can run at any angle but never across the binding.
 */
function bound(spine: Pt[], o: Pt, f: Pt): Pt {
  let p = f
  for (let pass = 0; pass < 8; pass++) {
    for (const c of spine) {
      const r = Math.hypot(c.x - o.x, c.y - o.y)
      const d = Math.hypot(c.x - p.x, c.y - p.y)
      if (d > r) p = { x: c.x + ((p.x - c.x) * r) / d, y: c.y + ((p.y - c.y) * r) / d }
    }
  }
  return p
}

export type Matrix = [number, number, number, number, number, number]

/** A slice of the lifted page, and where the slice is drawn. */
export interface Band {
  /** Where the slice lies in the page, before it is lifted. */
  poly: Pt[]
  matrix: Matrix
}

export interface Roll {
  /** The part of the page still lying flat. */
  flat: Pt[]
  /**
   * The lifted part, nearest the roll's start first: two slices that rise,
   * three that turn over the top (showing the page's back), one lying on
   * the flat part. A slice the page does not reach is null.
   */
  bands: (Band | null)[]
  /** The page beneath that the lifted part has left open. */
  bare: Pt[]
  /** The roll's leading edge, and the direction pointing off it, onto the bare page. */
  edge: Pt
  off: Pt
  /** The way from the bend onto the flat part. */
  n: Pt
}

/** How far up the screen a point lifted off the page is drawn, per unit of height. */
const TILT = 0.4
const FRONT = 1
const BACK = 3
const SLOTS = FRONT + BACK + 1

/** The distance along the page, from the roll's start, to a point `d` of the way over (L - r sin(L / r) = d). */
function unrolled(d: number, r: number): number {
  if (r < 0.5 || d >= Math.PI * r) return (d + Math.PI * r) / 2
  let lo = 0
  let hi = Math.PI * r
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (mid - r * Math.sin(mid / r) < d) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * The page lifted by a finger, with a bend of radius `r`: the page leaves
 * the flat along the line where the roll starts, curls up over a cylinder
 * seen from above, and lies back along the flat part with its back showing.
 * Seen from above, a cylinder is a page narrowed by the cosine of how far
 * round it has gone, so each slice is an ordinary affine map. With `r` 0
 * the bend is a plain crease.
 */
export function roll(rect: Rect, o: Pt, f: Pt, r: number): Roll {
  const page = corners(rect)
  const dx = f.x - o.x
  const dy = f.y - o.y
  const d = Math.hypot(dx, dy)
  const none = (): Roll => ({
    flat: page,
    bands: Array(SLOTS).fill(null),
    bare: [],
    edge: o,
    off: { x: 1, y: 0 },
    n: { x: -1, y: 0 },
  })
  if (d < 0.05) return none()
  const n = { x: dx / d, y: dy / d }
  const tau = { x: -n.y, y: n.x }
  const rr = r < 0.5 ? 0 : r
  const L = unrolled(d, rr)
  const T = { x: o.x + n.x * L, y: o.y + n.y * L }
  const nu = (p: Pt) => (p.x - o.x) * n.x + (p.y - o.y) * n.y
  const reach = L - Math.min(...page.map(nu))
  if (reach <= 0) return none()
  const flat = cut(page, T, n, 1)
  const at = (w: number): Pt => ({ x: T.x - n.x * w, y: T.y - n.y * w })

  // Where a point w along the lifted page is drawn, as a distance along n from the roll's start.
  const half = (Math.PI * rr) / 2
  const height = (w: number) => (w <= Math.PI * rr ? rr * (1 - Math.cos(w / (rr || 1))) : 2 * rr)
  const g = (w: number) => (w <= Math.PI * rr ? -rr * Math.sin(w / (rr || 1)) : w - Math.PI * rr)
  const band = (w0: number, w1: number): Band | null => {
    const hi = Math.min(w1, reach)
    if (hi - w0 < 0.5) return null
    // Two pixels past its end, so neighbouring slices overlap and leave no seam.
    const poly = cut(cut(page, at(w0), n, -1), at(hi + 2), n, 1)
    if (poly.length < 3) return null
    const k = (g(hi) - g(w0)) / (hi - w0)
    const a = tau.x * tau.x - k * n.x * n.x
    const b = tau.x * tau.y - k * n.x * n.y
    const dd = tau.y * tau.y - k * n.y * n.y
    const c = g(w0) - k * w0
    const e = T.x - (a * T.x + b * T.y) + n.x * c
    const ff = T.y - (b * T.x + dd * T.y) + n.y * c
    // Seen a little from above, a point lifted off the page is drawn higher:
    // that is what curves the page's top and bottom edges round the bend.
    const z0 = height(w0)
    const kz = (height(hi) - z0) / (hi - w0)
    const up = TILT * kz
    return {
      poly,
      matrix: [a, b + up * n.x, b, dd + up * n.y, e, ff - TILT * (z0 - kz * w0) - up * (n.x * T.x + n.y * T.y)],
    }
  }
  const bands: (Band | null)[] = []
  // Once the page has gone right over the bend, its face is hidden under its own back; drawn
  // anyway it peeks out where the tilt moves the back aside.
  const wrapped = rr > 0 && reach >= Math.PI * rr
  for (let i = 0; i < FRONT; i++) bands.push(wrapped ? null : band((i * half) / FRONT, ((i + 1) * half) / FRONT))
  for (let i = 0; i < BACK; i++) bands.push(band(half + (i * half) / BACK, half + ((i + 1) * half) / BACK))
  bands.push(band(Math.PI * rr, reach))

  const lead = rr === 0 ? 0 : reach >= half ? -rr : -rr * Math.sin(reach / rr)
  const edge = { x: T.x + n.x * lead, y: T.y + n.y * lead }
  return {
    flat,
    bands,
    bare: cut(page, edge, n, -1),
    edge,
    off: { x: -n.x, y: -n.y },
    n,
  }
}

/**
 * A drag that is mostly sideways lifts a corner of the page that grows with
 * how far the finger has gone, never with the angle alone: otherwise the
 * corner stands at full size from the first pixel and falls flat at once
 * when the page is let go. The finger's line is kept from tilting more than
 * the page above or below it allows for the distance gone.
 */
function capTilt(binding: Pt[], o: Pt, f: Pt): Pt {
  const d = Math.hypot(f.x - o.x, f.y - o.y)
  if (d < 1e-6) return f
  const top = Math.min(...binding.map((c) => c.y))
  const bottom = Math.max(...binding.map((c) => c.y))
  const reach = f.y > o.y ? o.y - top : bottom - o.y
  const cap = Math.min(1, d / Math.max(1, reach))
  const s = (f.y - o.y) / d
  if (Math.abs(s) <= cap) return f
  const toward = Math.sign(f.x - o.x) || Math.sign(binding[0].x - o.x) || -1
  return { x: o.x + toward * d * Math.sqrt(1 - cap * cap), y: o.y + Math.sign(s) * d * cap }
}

/**
 * The finger's nearest place, along the line from the grabbed point, that
 * keeps every `binding` point flat: the page can lift at any angle but
 * never be torn from its spine. `radius` is the bend at a given way over.
 */
export function held(
  binding: Pt[],
  o: Pt,
  f: Pt,
  radius: (over: number, away: number) => number,
  span: number,
): Pt {
  const aimed = bound(binding, o, capTilt(binding, o, f))
  const at = (s: number): Pt => ({ x: o.x + (aimed.x - o.x) * s, y: o.y + (aimed.y - o.y) * s })
  const ok = (p: Pt) => {
    const d = Math.hypot(p.x - o.x, p.y - o.y)
    if (d < 0.5) return true
    const n = { x: (p.x - o.x) / d, y: (p.y - o.y) / d }
    const L = unrolled(d, radius(Math.min(1, d / span), d))
    return binding.every((c) => (c.x - o.x) * n.x + (c.y - o.y) * n.y >= L - 0.5)
  }
  if (ok(at(1))) return at(1)
  // The furthest along the line that keeps the binding; a bisection, so the
  // page moves smoothly however the finger does.
  let lo = 0
  let hi = 1
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (ok(at(mid))) lo = mid
    else hi = mid
  }
  return at(lo)
}
