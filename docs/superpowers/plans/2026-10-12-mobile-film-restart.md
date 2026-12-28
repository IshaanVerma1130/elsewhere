# Mobile: the landing film sometimes "restarts" mid-scroll — Findings

Owner's report: on a phone, scrolling through the landing film, the site sometimes abruptly restarts. Not every time.

Two causes look identical from the outside and need opposite fixes: (a) the browser kills and reloads the tab (iOS and Android do this under memory pressure), or (b) the film jumps back without a reload (ScrollTrigger recalculating its pins, typically when the address bar resizes the viewport).

## Measured (2026-10-12)

Headless system Chrome over CDP, dev build, iPhone emulation (390 px wide, DPR 3, touch, iOS user agent), real touch-scroll gestures (`Input.synthesizeScrollGesture`, touch source) through the whole film.

**(b) Jump without reload: not reproduced.**
- 4x CPU, the viewport height toggled 664 ↔ 745 px every third swipe (the address bar showing and hiding): 27 swipes to the end, no backward jump in scrollY or film progress, the pin spacer's height constant (12,559 px), one page load (`sessionStorage` counter 1, navigation type `navigate`).
- The code agrees: GSAP 3.15 sets `ignoreMobileResize` on touch devices by default, so a height-only change under 25% does not refresh the pins. `resnapHash()` stops after the first touch. Nothing else calls `ScrollTrigger.refresh()` mid-scroll.

**(a) Memory: a strong candidate.**
- JS heap stays small: 45-71 MB.
- Composited layer memory (layer area × DPR² × 4 bytes, an upper bound: WebKit backs 3D-transformed layers whole, Chrome tiles them) sits at 400-500 MB through most of the film and **peaks at ~874 MB between 71% and 81%**, the desk beats.
- The peak is one layer: `div[data-film=desk]`, 5149 × 2741 CSS px, ~508 MB on its own. The desk element is the stage's size, but on a phone its SVG room drawing overflows on purpose (`.film-desk__frame--tall .film-desk__svg { overflow: visible }`, so beat 15's pan does not find the room cut off), and the layer is drawn at the desk's compensating `scale(2.857)` on top of DPR 3.
- iOS Safari kills a tab's web process around this range on many iPhones, and the page reloads with no message. That matches "abrupt", "mid-scroll" and "not every time" (it depends on what else the phone holds).

**What clipping did (CSS injected, Chrome):**
- `clip-path: inset(0 -150% 0 0)` or `-250%` on `.film-desk`: peak 874 → 377 MB at every sampled point.
- But while the desk is still visible, the stage reaches up to **2.07 desk-widths past its right edge, 0.30 heights above it and 0.085 below** (measured frame by frame through the pan). A clip that leaves room above and below (`inset(-35% -225% -12% 0)`) no longer saved anything, and at one point cost more.
- So no clip is shipped: the one that saves memory would cut drawing that is briefly on screen.

## Confirm on the phone (owner)

1. iPhone: Settings → Safari → Advanced → Web Inspector on. Connect to the Mac, open Safari → Develop → [the iPhone] → the landing page.
2. In the console, before scrolling: `sessionStorage.loads = Number(sessionStorage.loads || 0) + 1; performance.getEntriesByType('navigation')[0].type`. Then scroll through the film until it "restarts", and run it again. If `loads` went up and the type is `reload` (or the inspector disconnected and reconnected), it was a reload, not a jump.
3. For memory: Develop → [iPhone] → the page → Timelines → record Memory (and Layers) while scrolling through the desk beats (the "Desk" chapter on the rail). A jump to ~1 GB right before the restart confirms (a).
4. Android: `chrome://inspect` on the Mac, same console lines; `chrome://discards` on the phone shows a tab that was discarded.

## If confirmed (next steps, in order)

1. Stop the desk being one huge layer on phones: draw the tall frame's room only as far as the pan needs (crop the SVG's `viewBox` to the frame plus the measured 2.1 widths to the right and the 0.3/0.1 heights above/below, rather than letting the whole drawing overflow).
2. Do not pre-scale the desk by `1 / CAMERA_PULLBACK.scale` on phones; scale the drawing's units instead, so the layer is not drawn at 2.86× × DPR 3.
3. Re-measure with the harness above; target a peak under ~400 MB at DPR 3.
