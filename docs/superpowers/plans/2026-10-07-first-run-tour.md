# First-login guided tour — Plan

**Goal:** After a user's first sign-in, a short guided tour explains the app. Skippable and replayable. Branch `feat/first-run-tour`. Build it last, because it points at the final UI.

## Design

- **Custom and dependency-free**: a `Tour` component with spotlight + popover, anchored by `data-tour="…"` attributes. Reuse `lib/reader/popover-place.ts` for placement if it fits (**verify**). Reasons: it matches DESIGN.md, we control focus and a11y (focus trap, Esc to skip, `aria-live` step text, `prefers-reduced-motion`), and it avoids a dependency.
- **Two short tours, not one long one** (a book-less new user can't be shown the studio):
  - `library` (first sign-in): add a book, **Find free books** (Gutenberg), settings and storage, theme.
  - `reader` (first time a book is opened): reading and the narration rail, **Audio Studio** button, player bar.
  - The studio explains itself through its numbered steps, so it gets no tour.
- Controls on every step: Next, Back, Skip tour. Final step: Done.
- **Persistence per account, not per browser**, so a second device doesn't re-tour: add `tourSeen` (jsonb or two timestamps) to the user's row in `lib/db/schema.ts`, with a small `POST /api/settings/tour` route. **Migration applies to both `DATABASE_URL` and `DATABASE_URL_TEST`** (CLAUDE.md). Cheaper alternative: localStorage only, no migration, re-tours on each new browser. **Confirmed: database column.**
- Fail-safe: if the flag can't be read, don't show the tour. Never block the page on it.
- Replay: "Replay tour" in Settings and in the More menu; clears the flags.
- Don't show it while an upload or generation is running, over a modal, or on the signed-out `/try` sample.
- Steps whose anchor isn't on screen at that width (phone More menu) are skipped, not shown floating.

## Tasks

1. Migration and tour-state helpers (+ route).
2. `Tour.tsx`, `useTour(name)`, step definitions in one file.
3. Add `data-tour` anchors (library, reader, studio button).
4. Replay entries.

## Tests (few)

- Hook: shows when unseen, never when seen or when the read fails; Skip persists as seen.
- Steps with a missing anchor are skipped.

Verify manually with a fresh account in system Chrome at desktop and phone widths. `build:verify` required.

## Built (2026-10-12)

- `user_settings.tour_library_seen_at` / `tour_reader_seen_at` (migration 0026, applied to both databases); `lib/tour/db.ts` (`tourPending` fails closed), `POST /api/settings/tour` (mark seen), `DELETE` (replay).
- `components/tour/Tour.tsx` reuses `placePopover` (verified it fits). The spotlight is clipped to the visible part of its anchor, and the tour scrolls only to an anchor that is off screen and fits on it: centring the reading column (the whole book tall) moved the reader to the middle of the book in the first try.
- Replay is in Settings only, not the More menu: Settings is where it is looked for, and the More menu is already long on a phone.
