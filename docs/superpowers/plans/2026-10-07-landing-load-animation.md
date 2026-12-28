# Landing: the film's animations are not ready when the visitor starts scrolling — Plan

Branch `fix/landing-film-boot`. Bug report: on first load the visitor scrolls past the hero with no animations; coming back to the top and waiting a couple of seconds, they play.

## Evidence so far (read from the code, not yet measured)

- `components/landing/film/Film.tsx` boots in a `useEffect` (so only after hydration), then runs a **waterfall**: dynamic `import()` of `gsap`, `ScrollTrigger`, `MotionPathPlugin` and `./beats` (about 2,600 lines of beat builders, ~1,300 of them the book) → `build()` creates one 17-beat pinned timeline → `ScrollTrigger.refresh()`. Nothing animates until all of that finishes.
- Until then the section is static server HTML with a reserved-height pin spacer ("its height is reserved in CSS so nothing jumps"), so the page is fully scrollable while the stage is un-animated. A visitor who scrolls early moves through an empty or unanimated stage. After `build()`, the timeline catches up to the scroll position, which is why returning to the top shows the animation.
- `app/page.tsx` is `force-dynamic` (it reads the session and loads the sample), so the HTML itself already arrives late, and the work above only starts after that.
- Unclear from the report: "we scroll past the hero **automatically**". Either the visitor scrolls at once, or something moves `scrollY` by itself (scroll restoration on reload, `resnapHash()`, the pin spacer being inserted). **Repro first** with a hard reload at the top, with and without a `#hash`, logging `scrollY` over time.

## Measured (2026-10-07): the waterfall is not the long pole

Cold load of `/`, production build, headed Chromium under Xvfb in a CPU-only container (slower than the owner's Mac):

| | 1x CPU | 4x CPU |
|---|---|---|
| FCP | 665 ms | 1,003 ms |
| Film chunks fetched (gsap, ScrollTrigger, beats) | 756-800 ms | 2,309-2,344 ms |
| Pin spacer in place | 882 ms | 2,912 ms |
| **Main thread frozen right after** | **32 s** | **107 s** |

- The import waterfall costs ~25-50 ms after hydration; fix 1 below (load earlier) would save little.
- The freeze is `build()` itself, and it is the same forced-restyle storm as `landing-theme-switch-lag` (GSAP reading `--stage-*` start values with `getComputedStyle` on every colour keyframe). Scrolling runs on the compositor meanwhile, so the visitor scrolls through a stage nothing is animating. That is the bug report.
- **Fixed** in `fix/landing-film-colour-tweens`. After it: longest frame after boot 555 ms at 1x (was 32 s), 3.1 s at 4x (was 107 s).
- Still left: at 4x a 3 s frame remains, which a slow phone could feel. Fix 3 (stage the build) is the candidate if a real phone still shows it; fix 2 (CSS intro) covers the moment before the film is live.

## Decided (owner, 2026-10-07): hold the visitor at the film until it is live

The visitor must never scroll past an un-built film and have to scroll back up to see it. So candidate fix 4 becomes:

- **Hold, do not skip.** If the visitor scrolls into the film before it is live, scrolling stops at the film's start (the pin's top) and stays there until the film is live. Then it continues from the first beat. No jump to "catch up" progress, because that is the skipped animation the owner does not want.
- **A loader on the stage while held.** CSS only, animating `transform`/`opacity` so it runs on the compositor: `build()` freezes the main thread (0.5 s at 1x here, about 3 s at 4x), and a JS-driven spinner would freeze with it. It shows only while the visitor is actually held, never on a load where the film is live before they reach it. It fades out as the film goes live.
- **Never a trap.** A hard time limit (a few seconds after the hold starts) and the existing `film-failed` path release the hold and show the stills. Reduced motion never holds (it loads nothing and shows the stills). Keyboard, wheel, touch and scrollbar dragging all respect the hold, and the hold releases at once if the visitor scrolls back up.
- **Not a full-page loading screen.** That would delay the first thing every visitor sees (first paint is ~0.4 s) to cover a gap most desktop visitors never reach.

Test: the hold engages when scrolling into an un-built film and releases when it goes live (or on the time limit). Verify at 4x CPU and on a real phone: scroll immediately on load and never see the stage un-animated, never land past beat one.

## Built (2026-10-12): the hold

`components/landing/film/hold.ts`, an inline script `app/page.tsx` puts right after the film, so it runs as the HTML is parsed. A first version installed from Film's effect came too late: dev build, headless Chrome at 4x CPU, real wheel input from first paint, the visitor reached scrollY 1,500 before hydration ran the effect, and the film went live at 4.9 s with them already deep inside it (the original bug, reproduced).

With the inline script, same run: held at scrollY 0 from 1.7 s (`overflow: hidden` on <html>, `data-holding` on #film, loader dots at opacity 1), released at 3.2 s when the film went live, visitor still at beat one. The hold is CSS, so it holds through build()'s main-thread freeze. Up-scroll (wheel, touch, keys) releases at once; after 6 s it releases and shows the stills (`film-failed`). The film's start is usually scrollY 0 (it opens the page), so the hold triggers on leaving the start, not on crossing it from above.

Not verified: a real phone. iOS Safari before 16 ignores `overflow: hidden` on <html> for touch scrolling, so there the hold may not stop a flick.

## Phase 1: measure before fixing

Add temporary `performance.mark`s (not shipped): script evaluated → hydrated → `boot()` called → each import resolved → `build()` start/end → `refresh()` end. Record in system Chrome with a Performance trace at no throttle and at 4× CPU slowdown, cold cache. Output: how long from first paint to "film live", and which segment dominates (fetch waterfall, parse, `build()`, or refresh). Record the numbers in this file.

## Candidate fixes (apply in this order, re-measure after each)

1. **Start loading earlier, in parallel.** Kick the four imports off at module evaluation of `Film.tsx` (client only, `typeof window`), not inside the effect, so they download while React hydrates. Add `modulepreload` hints if the chunks are stable.
2. **A first frame that animates without JS.** The opening beat (the h1 arriving) gets a CSS-only intro that runs from first paint and is handed over to GSAP when it is live, so the hero is never an unanimated blank while the timeline loads. Respects reduced motion (which already shows stills).
3. **Cheaper `build()`.** If `build()` is the long pole, split the builders across frames (`requestAnimationFrame`/`scheduler.yield`) or build later beats lazily as the scroll approaches them; the opening beats must be live first.
4. **Never be scrolled past an un-built film.** If `scrollY` is already inside or beyond the film when it goes live, jump the timeline to that progress with no visible catch-up, and make sure the stage shows something sensible meanwhile (the stills, or the first frame).

## Tasks

1. Instrument and measure; write the numbers here.
2. Eager imports at module scope; re-measure.
3. CSS intro for the first frame; hand-off to GSAP without a flash.
4. Only if still slow: stage the build.
5. Early-scroll case.

## Tests (few)

- The film does not require an effect tick to begin loading its chunks (a module-level start), a regression for the waterfall.
- Early-scroll: when the film goes live with `scrollY` past its start, the timeline lands on the matching progress (the bug the report describes).

Verify in system Chrome at 4× CPU slowdown and on a real phone: scroll immediately on load and see animations or a sensible first frame throughout. `build:verify` required.
