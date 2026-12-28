# Responsive audit — 21 September 2026

Code-level audit of every surface: `/library`, `/books/[id]`, `/signin`,
`/settings`, `/logs`. Scored against the Impeccable audit dimensions;
findings below are verified in the source, not inferred from a screenshot.

| # | Dimension | Score | Key finding |
|---|---|---|---|
| 1 | Accessibility | 3 | Transport controls are 32px targets, under the 44px floor |
| 2 | Performance | 4 | Marks memoised; one authored transition; no layout thrash |
| 3 | Responsive design | 3 | Narration rail overlapped the column between 1280 and 1520 (**fixed**; placement measured since 29 Sep) |
| 4 | Theming | 4 | Two authored grounds, tokens throughout, no hard-coded colour |
| 5 | Implementation integrity | 4 | Detector: 0 anti-patterns |
| **Total** | | **18/20** | Excellent — minor polish |

## Fixed in this pass

**P0 — the narration rail sat on top of the panel.** `NarrationRail` was
`fixed right-6 … xl:block`: shown from 1280px, 224px wide, 24px from the
viewport edge. The page is a centred `max-w-5xl` (1024px) container, so the
margin beside it is `(100vw − 1024) / 2` — **128px at 1280px**, against the
248px the rail needs. It overlapped the column by 120px, covering the voice
selector and the delete control.

Two things were wrong, and only fixing the breakpoint would have left the
second: the rail was anchored to the *viewport edge* rather than to the
*text column*, so on a wide screen it also drifted far from the prose it
annotates and stopped reading as a margin note. It is now
`left-[calc(50%+33.5rem)]`, which holds a real 24px gutter beside the
column at every width, and appears from 1560px — the width at which
512 + 24 + 224 + 20 actually fits.

*Superseded 29 September 2026.* That sum assumed the text ran the full
64rem container. It does not: the column is `max-w-[68ch]` beside the
contents list, so it ends well short of the container, and the breakpoint
hid the rail at 1280, 1440 and 1512 with room to spare. The rail is now
placed from measurement (`lib/reader/rail-placement.ts`,
`hooks/useRailPlacement.ts`): 16px right of the article's measured edge,
`clamp(free − 28, 0, 224)` wide where `free` is
`documentElement.clientWidth` minus that edge, shown from a 640px viewport
when it comes to at least 168px, and hidden while a sheet (the Audio
Studio) is open over that margin. Measured in Chrome: 1280 → 199px wide at
x=1054; 1440, 1512 and 1728 → 224px; 1100 → hidden, the pill alone.

**P1 — long URLs could push the page sideways.** Cleanup used to delete
every URL; as of today they survive into the reading text, which is correct.
But an unbroken 80-character token has no break opportunity, so it widens
the reading column and scrolls the whole document horizontally on a phone.
No `overflow-wrap` existed anywhere in the codebase. Every block that
carries book text now takes `break-words`, with a test.

**P2 — the way back to the narration could be invisible.** The pill hid
itself above 1280 on the assumption the rail had taken over. Between 1280
and 1520 the rail *was* up but overlapping, so the affordance was both
misplaced and, as a pill, gone. The pill is now shown at every width.

## Outstanding

**P2 — touch targets below 44px.** `PlayerBar` previous/next/locate are
32px (`h-8 w-8`) and play is 36px; `ThemeToggle`, `CardDelete` and the
dropzone controls are the same. Fine for a mouse, tight for a thumb, and
the stated primary scene is a tablet. Raising the hit area without
changing the drawn size (a pseudo-element or padding) would cost nothing
visually.

**P3 — six type sizes off the documented ramp.** 17px on `/signin` and
`/library`, 13px and 12.5px in `ChapterNav`, `CardDelete` and the jump
pill. All chrome, all pre-existing. Either add the steps to DESIGN.md or
move them onto `title`/`body-secondary`.

## Verified sound

- **No page-level horizontal overflow.** The only element wide enough to
  cause it is the logs table (`min-w-[40rem]`), and it is correctly wrapped
  in `overflow-x-auto`.
- **Grid blowout is guarded.** Both book-page grids use
  `minmax(0,1fr)` rather than `1fr`, so a long chapter title cannot widen
  the column. The library grid steps 2 → 3 → 4 across `sm` and `lg`.
- **The transport is clear of the text.** `pb-64` on the book page, and
  anything floating above the band offsets from a *measured* bar height
  published as a CSS variable rather than a constant.
- **The chapter sidebar collapses below `md`**, giving the text the whole
  viewport on a phone — which matches the stated primary scene.
- **The transport is one row** and drops speed below `sm` and voice below
  `md` rather than wrapping the band into two rows.
- **The chunk row cannot overflow.** Past 240 chunks a mark stands for a
  run of them; at 1105 chunks the old one-mark-per-chunk row demanded
  2,200px of a band the width of the screen.
