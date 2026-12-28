# Landing: changing the theme hangs for 2–3 seconds — Plan

Branch `fix/landing-theme-switch`. Bug report: on the landing page the theme does not change instantly; the page hangs and then shows it 2–3 seconds later.

## Root cause (strong evidence from the code; confirm with one trace)

- `components/chrome/ThemeToggle.tsx` `choose()` wraps `document.documentElement.dataset.theme = next` in `document.startViewTransition(apply)`. The browser cannot paint the new state until that callback and the work it triggers have finished.
- `components/landing/film/Film.tsx` observes `data-theme` with a `MutationObserver` that **rebuilds the whole film**: `build()` (`mm.revert()`, then all 17 beat builders including the ~1,300-line book) → `ScrollTrigger.refresh()` → scroll/progress restore. It does this because the tweens' start colours are *resolved hex values* read once from `readCurrentPalette()`, so a new ground needs new start values (see the file's own comment).
- A `MutationObserver` callback is a microtask: it runs immediately after `apply`, **inside the transition's update window, before the new theme is painted**. So the theme's first paint waits for the entire rebuild. That matches "hang, then the theme appears".

## Measured (2026-10-07): the cause is not where this plan put it

Production build, headed Chromium under Xvfb in a CPU-only cloud container (slower than the owner's Mac, so read the ratios, not the absolute times):

- The film's `data-theme` observer does rebuild synchronously, but the rebuild's cost was **forced style recalculation**, not `build()`'s JS: 12.6 s at the top of the page (9.7 s at scrollY 3600, 32 s at 18600; 45 s at 4x CPU), of which 12.1 s was `UpdateLayoutTree`. 196 forced recalcs, each restyling ~2,000 elements.
- 173 of them came from GSAP's CSSPlugin `init`, which reads `getComputedStyle(el).getPropertyValue('--x')` for the start of every tweened custom property. `stageColours()` tweened six `--stage-*` variables through ~27 keyframes on `.film-stage`, so each keyframe's init restyled the stage's whole subtree right after the previous one had written to it.
- **Fixed** in `fix/landing-film-colour-tweens`: `stageColours()` tweens a plain progress value and writes the variables in `onUpdate`. The rebuild drops to 1.3 s at the top (1.4 s at 9000; 7.3 s at 4x), 28 forced recalcs, median 4.7 ms. The same change fixes most of `landing-load-animation`, which had the same cause.
- Still left: about 1.3 s here (557 ms recalc, 227 ms layout, the rest the rebuild's JS) runs before the new theme paints. Fix 1 below (paint first, rebuild after) is still worth doing for that remainder; fix 2's "tween with `var(--…)`" is no longer needed for speed.

## Phase 1: confirm

One Performance trace in system Chrome (no throttle, then 4× CPU) of a theme change on `/`: expect one long task, dominated by `build()` and `ScrollTrigger.refresh`, ending right before the first paint of the new theme. Note the duration here.

## Fix

1. **Paint first, rebuild after.** Do not rebuild inside the transition. In the observer, defer with `transition.finished` (or two `requestAnimationFrame`s when there is no transition) and then `requestIdleCallback`; the page's own CSS variables repaint the theme immediately, the stage follows it, and the rebuild happens in the background. Keep the existing scroll/progress restore.
2. **Remove the need to rebuild (preferred, if feasible).** Tween the stage with `var(--…)`-driven values or an overlay/opacity rather than resolved hex start values, so a new ground is picked up by CSS alone and the timeline survives untouched. Beat 10 (turning through all four grounds) uses the explicit `PALETTES`, which stay. **Spike first**: if more than a few builders depend on resolved start colours, keep fix 1 and drop fix 2.
3. Whichever lands: while the rebuild runs in the background, the stage must not flash transparent or the wrong ground (the file already restores `--stage-*` on revert; keep that).

## Tasks

1. Trace and record the baseline.
2. Defer the rebuild (fix 1); re-trace: first paint of the new theme should no longer wait on `build()`.
3. Spike fix 2; keep only if clean.

## Tests (few)

- Regression: a theme change paints before the film rebuilds. With a fake timeline builder, the rebuild is not invoked synchronously inside the `data-theme` mutation. This names the bug.
- After the rebuild, the visitor stays at the same film progress (existing behaviour; keep its test if one exists).

Verify in system Chrome at 4× CPU slowdown: theme change is visibly instant, no stage flash. Related: `reader-theme-switch-stutter` shares `ThemeToggle.choose()`; build them on separate branches and keep edits to that function minimal.
