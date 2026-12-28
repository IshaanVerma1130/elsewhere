# Landing compare: "Where they win" leaves most of the screen empty — Plan

Branch `fix/landing-compare-space`. Bug report (owner's screenshot, desktop): row 6 "Where they win" shows its five cards at the top, then roughly 850 px of bare ground before "Prices and features as of October 2026 — sources" and the Sources disclosure. The heading and the route are off screen in the shot.

## What the code says (verify before relying on it)

- `components/landing/compare/compare.css`: with script and full motion, `.cmp-stage` is pinned at a fixed `height: calc(100svh - var(--cmp-nav-h))`, and `.cmp-pin` reserves that plus `5 * 100svh` of scroll. The stage's content (heading, route, one row of cards) is shorter than a viewport on a desktop, so the bottom of the stage is empty. Once the pin releases on the way to the footnote, that empty bottom scrolls into view, followed by the footnote (`mt-8`). This is the likely source of most of the gap.
- All six rows sit in one grid cell (`.cmp-row { grid-area: 1 / 1 }`), so the cards block is as tall as the tallest row, and at ≥960 px every card in a row stretches to the longest card. In row 6 that is ours (~60 words against 10-20 for the others), so four of the five cards are mostly empty.
- **Verify first:** which state the screenshot shows (inside the pin at the last waypoint, or just after it releases), at 1280×800, 1440×900, 1920×1080 and 390×844, with screenshots of every row. Note where the empty space is in each and how tall it is. Check rows 1-5 for the same.

## Fix (choose after the screenshots; re-shoot after each)

1. **No empty stage after the pin.** Either size the stage to its content when the content is shorter than the viewport (keep the pin, centre or top-align the content, shrink the reserved height to match), or bring the footnote and the Sources disclosure into the stage under the cards so they arrive with the last row. Keep `compare.css`'s rule that nothing below moves when GSAP arrives (the reserved height must still equal the spacer ScrollTrigger builds).
2. **Cards that fit their content.** At ≥960 px, align cards to the start (`align-items: start` on `.cmp-cards`) so short cards stop stretching, or let our card span two columns when its text is much longer. Shortening our own copy for row 6 is also on the table; the claims must stay sourced (`data.ts`).
3. Phone (≤639 px) already uses a compact one-card-per-line layout; check it does not regress.

Use the emil-design-eng and apple-design skills for spacing and rhythm.

## Tests

No unit test for layout. Verify with before/after screenshots at the four sizes above, every row, in light and Ink grounds, plus reduced motion (the table view). `build:verify` before the PR.

## Measured and fixed (2026-10-12)

Headless system Chrome over CDP, dev server, at the last waypoint and just after the pin releases. Empty stage under the last row's cards:

| Size | Before | After |
|---|---|---|
| 1920×1080 | 276 px, then the footnote's margin | 33 px (the stage's bottom padding) |
| 1280×800 | 134 px | 25 px |
| 390×844 | (stage was a full screen) | 93 px (the tallest row reserves the cell) |

The gap was the stage being exactly one screen tall whatever its content; it grows with screen height, which is how the report's tall screen showed ~850 px. Fix: the stage is content-sized (`max-height` one screen), the reserved pin height uses the measured stage height (`--cmp-stage-h`, set in the trigger's `start`, so it follows every refresh), and at ≥960 px cards align to their own content. `.cmp-pin` height equals the spacer's at all three sizes, so the reserve leaves no gap of its own. During the pin the screen below a short stage is still ground, which is what pinning a stage shorter than the screen means.
