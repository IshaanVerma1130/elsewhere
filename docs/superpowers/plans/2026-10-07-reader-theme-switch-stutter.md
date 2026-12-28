# Book page: the theme-switch animation stutters — Plan

Branch `fix/reader-theme-switch`. Bug report: inside a book, the theme change animation is very stuttery.

## What the code says

- The switch is a View Transition wipe: `ThemeToggle.choose()` calls `startViewTransition(apply)`, and `app/globals.css` animates `::view-transition-new(root)` with `m-ground` (a 620 ms `clip-path` reveal, top to bottom).
- `::view-transition-new(root)` is a **live** rendering of the new state of the page, not a frozen picture. Anything on the page that repaints during those 620 ms forces the browser to re-render that whole full-viewport layer every frame.
- The book page has plenty that repaints: elements with colour transitions (`transition-colors`, `.press`, the band's `duration-500`) that all start animating the moment the theme variables change, the narration's word underline (driven at about sixty updates a second while playing), the player bar's progress, and a very large document (one element per passage, margin notes, marks).

## Hypotheses to test (not yet measured)

- **H1 (leading):** colour transitions on many elements run concurrently with the wipe, so the live "new" layer re-rasterises on every frame for ~500 ms.
- **H2:** the narration paint loop and the player's progress keep invalidating the layer when audio is playing.
- **H3:** the size of the document makes each re-rasterisation expensive, and the root snapshot is one huge layer.
- Landing is not affected by these (it has its own cause, see `landing-theme-switch-lag`), so do not assume one fix cures both.

## Phase 1: measure

In system Chrome, on a long book (hundreds of passages), record a Performance trace of a theme change at no throttle and at 4× CPU: once idle, once with narration playing. Look at dropped frames, "Recalculate style"/"Paint" per frame during the wipe, and which elements animate. Compare with the switch on `/library` (small DOM) to see how much is document size. Record the findings here; confirm or reject H1–H3 before changing anything.

## Measured (2026-10-07)

Production build, headed Chromium under Xvfb in a CPU-only container (slower than the owner's Mac). 900 ms after clicking a new ground:

| page | elements | style recalc | CSS transitions started | median frame | frames >20 ms |
|---|---|---|---|---|---|
| long book (Pride and Prejudice, 705 passages) | 10,057 | 339 ms | 359 | 33 ms | 14 |
| small book (14 passages) | 510 | 331 ms | 224 | 17 ms | 10 |
| /library | 171 | 64 ms | 50 | 17 ms | 8 |

- **H1 holds.** Hundreds of `transition-colors` transitions (122 contents-rail ticks alone) start with the switch and restyle large parts of the page every frame under the wipe. Paint (45 ms) and JS (45 ms) were small.
- **H3 holds for what is left.** After fix 1, the remaining cost is seven full-document restyles (~2,700 elements each): the flag going on, five from the view transition's own lifecycle (building and updating its pseudo-elements, +31 to +198 ms), and the wipe's animations ending. ~24 ms each at 1x, ~135 ms at 4x. No app code drives them; fewer styled elements (fix 3) is what would shrink them.
- **H2 not measured yet** (needs narration playing on a book with audio).

After fix 1 (`fix/reader-theme-switch`): transitions started 359 → 4; long book style recalc 339 → 155 ms, median frame 33 → 17 ms, frames over 20 ms 14 → 4 at 1x. At 4x the long book still drops frames (the H3 restyles).

## Fixes, in order of expected value (re-measure after each)

1. **No element transitions during the switch.** Set a flag on `<html>` for the transition's duration (`html[data-theme-switching] * { transition: none !important }`, cleared on `transition.finished`) so only the wipe animates.
2. **Quiet the paint loop.** Pause the narration word-underline loop and other per-frame updates for the 620 ms, then resume (the next frame repaints correctly); or skip the loop's work while the flag is set.
3. **Shrink what the transition re-renders.** Give the fixed chrome (running head, player bar) their own `view-transition-name` so they are separate small layers, and consider `contain`/`content-visibility` on off-screen passages so they cost nothing.
4. **Fallback for very large documents.** If the wipe still drops frames past a size/time budget, fall back to a short opacity fade or an instant switch for that page. `prefers-reduced-motion` already turns the wipe into a fade.

## Tasks

1. Measure and write down which hypothesis holds.
2. `data-theme-switching` guard in `choose()` and the CSS rule (touch `choose()` minimally; `landing-theme-switch-lag` edits the same function's neighbourhood).
3. Pause the per-frame loops during the flag.
4. Chrome layer split; re-measure; fallback only if needed.

## Tests (few)

- The flag is set for the transition and cleared when it finishes (and cleared if the transition is skipped or rejected), so a failed transition cannot leave all transitions disabled. That is the risk this fix adds.
- No test for smoothness itself; that is verified by trace.

Verify in system Chrome with a trace before/after, with narration playing, at 4× CPU slowdown. Smoothness target: no frame over ~20 ms during the wipe. `build:verify` required.

## Re-measured (2026-10-12): fix 3 not worth shipping

Headless system Chrome over CDP on the owner's Mac (dev build, so slower than production), Pride and Prejudice (708 passages, ~10,100 elements), scrolled to chapter 30, **4x CPU**, six ground changes, rAF frame times for 1.2 s after the click:

| | frames >20 ms | frames >50 ms | worst frame | median |
|---|---|---|---|---|
| as shipped (chapter-level `content-visibility: auto`) | 1-2 | 0-1 | 50-67 ms | 17 ms |
| plus per-passage `content-visibility: auto` (injected CSS) | 1-2 | 1 | 67-100 ms | 17 ms |

- Chapters already skip off-screen rendering (`ChapterSection`), so the style work fix 3 targeted is mostly gone; per-passage containment inside the visible chapters changed nothing measurable.
- What is left is one long frame as the wipe starts: the view transition capturing the page. Every other frame of the 620 ms wipe runs at 60 fps even at 4x.
- So fix 3 is not shipped, and read-along measurements are untouched. If a real phone still shows a stutter, the next lever is fix 4 (a cheaper transition for very large documents), not containment.
