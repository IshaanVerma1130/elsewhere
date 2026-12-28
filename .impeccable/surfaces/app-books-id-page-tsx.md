---
version: 1
slug: "app-books-id-page-tsx"
primary_target: "app/books/[id]/page.tsx"
related_targets: ["app/library/page.tsx","app/globals.css","components/player/PlayerBar.tsx","components/reader/ReaderPane.tsx","app/store"]
---

# Surface brief — the reading app

Scope: the whole product except the landing page — `/books/[id]` (lead),
`/library`, `/store`, the Studio, `/signin`, `/settings`, `/logs`. Visitor
mode: **Read** on the book page; Operate elsewhere, inside the same world.
Spec: `docs/superpowers/specs/2026-10-14-elsewhere-design-language-design.md`.

Audience: an avid reader on a tablet, laptop or UHD monitor, sat down for
an hour or more — immersed in fiction, annotating nonfiction, or half
listening. Nothing may assume they know how generation works.

Task: open the book, never lose your place, forget the app is there.

Constraints: no new paid dependencies; self-hosted fonts; every existing
test passes; accessible-name contract holds; existing audio plays without
regeneration; schema changes additive only. Phone button placement kept.

## Direction contract

THESIS: Every book is a bound edition. Refuses the reading-app default of a
neutral void with chrome bolted to the window edges, and the bookish
default of cream and serif: colour comes from each book's own cloth, at
full strength, and only there.

OWN-WORLD: Per-book cloth snapped to ~12 measured book-cloth swatches; a
flat foil gold for the wordmark and generated bindings' titles only; a ribbon as the single
place mark; tinted endpapers for empty and sign-in states. Literata for all
text, display optical size for headings; Archivo for numerals only. One
8px corner on every control and panel, 2px on covers, no pills: the
owner, 2026-10-20, "rounded UI components make it look AI-generated".
Quiet controls: words and borderless icons on the page's ground, a fill
on hover. One lit button per surface (and the player), lit from beneath
in the theme's own colours - the one gradient. One solid Sheet for every floating surface; blur only
on the Pages turn buttons, which float over moving text (the owner lifted
the blanket ban on 2026-10-19).

STORY: The reader sees their books as a shelf of distinct editions, trusts
the ribbon to hold their place, and reads with the app receding.

FIRST VIEWPORT: Reader: the text column centred, no headband (removed
2026-10-20: a colour bar the owner could not read), the bar laid on the column's own edges (never the window's),
a foot band with the player pill at its left (the page indicator at its
centre, in Pages), chrome dimming while narration plays, the player pill sinking to 20% after
2.5s of narration and back on hover, tap or focus. Two views:
Scroll everywhere, a two-column Pages spread above phone width. Library: a compact "Continue reading" strip in its book's cloth (two
lines of title at most; one row on a phone), tabs All / Want to read /
Finished with All the default, covers at one
scale on a shared shelf line, all scaled to the viewport.

FORM: Clothbound Edition — my top-ranked grounded candidate, chosen by the
owner over the rolled candidate 7; seed key `f23cabad`.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

FINISH — discharged 2026-10-20 (release v0.3.0). Finish review disposition
**fix**: eight material fixes (Archivo off words, uppercase labels and
eyebrows, comics offering no listening, the three radii, the one float
shadow, brand strings, cover fallback, side-stripe and decorative blur),
applied in one batch; the verdict pass scored seven resolved and one
partial, whose four remaining lines were then fixed. Deferred, not
material: Contents scrollbar gutter, Paper foot-band tint, library footer
alignment, a word for disabled "Download my notes", the phone "Back to the
narration" pill over text, and the landing page. DESIGN.md rewritten from
the build; all five shipping rasters carry embedded provenance.
