# Read-along glide and finish pass

Owner's brief (2026-09-23): the read-along scroll, "Back to the narration" and
jumping to a passage stutter; the narration strip is too big and repeats the
Studio button from the running head; the sleep timer icon is poor; the voice
preview speaker says nothing about itself; every popup (highlights, notes,
front matter) should animate; polish every button, component and string until
it reads as a finished product. Colour may change, but it is a paper reader.

## Evidence

Measured in the owner's Chrome, 10s of muted playback on the 1,105-passage
book: 373 frames (37 fps), 37 of them 100-167ms long - one per `timeupdate`.
`ReaderWithHighlight` subscribes to `offsetMs`, so every tick re-renders
`ReaderPane`, which is not memoised and re-runs `layoutChapter` for every
chapter and reconciles ~10,400 spans. The follow scroll then restarts an
eased animation from rest on every sentence, so each move begins at zero
velocity. Both read as stutter; the first is most of it.

## Phase 1 - read-along (P0)

1. `ReaderWithHighlight` selects the active sentence from the store, so it
   re-renders when the SENTENCE changes, not on every tick.
2. `ReaderPane`: layout memoised once per book; each block a `memo`
   component that only receives the narration when it is within the halo;
   `jump` stable. A sentence change re-renders a handful of blocks.
3. `ChapterNav`: the in-chapter progress line moves into its own small
   subscriber, so the list does not re-render per tick.
4. Follow scroll rewritten as a lazy follow with a critically damped
   spring: the page holds still while the narrated line sits in the
   reading zone, and glides it back to the reading line when it leaves.
   Retargets keep their velocity. A jump longer than a viewport dips the
   reading column, moves, and settles, instead of whooshing through pages.
5. A narration cursor in the margin - a Reading Blue rule with a soft
   gradient glow - glides from sentence to sentence.
6. Edge gradients under the running head and above the transport, so text
   dissolves into the bands instead of being cut.
7. "Back to the narration" points up or down to where the narration is,
   and enters and leaves with motion.

## Phase 2 - distill the narration strip

One line: state, one sentence of status, and Generate. The Studio button
goes (the head carries it; phones have it in More). Notices compact, with
a dismiss.

## Phase 3 - transport

Sleep timer: `Timer` glyph with a label; the ring stays. Voice preview:
tooltip, playing state shown as moving bars, "Preview" in words where
there is room. Transport labels unified.

## Phase 4 - one tooltip system

CSS tooltip (`data-tip`) for every icon-only control, animated, shown on
hover and keyboard focus, replacing native `title` tooltips.

## Phase 5 - popups and disclosures

A presence hook so menus and popovers animate OUT as well as in. Mark
popover rises from the selection, swatches stagger, the note field expands.
Front matter expands by height. Notes list staggers; a jump to a note
pulses. Contents list: the active row's fill glides between rows.

## Phase 6 - polish every surface

Library, settings, logs, sign-in, landing, sample: control heights, radii,
label styles, copy, states. Palette tuned only where measurement says so.

## Phase 7 - verify

Re-measure frames during playback. Desktop and phone in Chrome. Typecheck,
full suite, build:verify, finish review, DESIGN.md, PR, merge.
