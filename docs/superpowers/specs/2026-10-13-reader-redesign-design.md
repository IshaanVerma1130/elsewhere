# Reader redesign: the text first

Part 1 of three (reader → audio studio → library and store). Each part has
its own spec, plan and PRs. This one covers `/books/[id]` and the global
player. The Audio Studio itself is part 2 and is out of scope here, except
for where the reader hands off to it.

Mockups from the design session: `.superpowers/brainstorm/94129-1791900035/content/`
(`reader-layout.html`, `player.html`, `themes.html`). They are not committed.

## 1. Why

The owner's brief: remove anything on the reader that takes focus off
reading, taking inspiration from Apple Books (desktop and phone), without
copying it.

What the page shows today, seen on a fresh book (1984, 551 passages):

- A header with 11 controls: Library, Return to place, Contents, Notes, Aa,
  Studio, Focus, Export, Settings, Theme, Sign out. Below it, a coloured band
  with the chapter name.
- A strip above the text: "0 of 551 passages have audio", **Generate audio**,
  and the voice-model download line.
- A permanent chapter list beside the text (40+ rows for 1984).
- A bottom bar with a second **Generate audio**, a voice picker and Preview.
- Once audio exists, the bar holds previous/next passage, a scrubber drawn as
  one mark per passage (551–1,105 marks), sleep, speed and the voice picker
  again.

Success: on a book being read, the screen shows only the text, a faint
running head and a small player. Everything else is one click or tap away,
and nothing the reader does today is lost.

## 2. Decisions

| # | Decision | Chosen | Rejected, and why |
|---|---|---|---|
| D1 | Chrome while reading | **Hides**; returns on demand (Apple Books) | A permanent quiet bar: still five controls in view at all times |
| D2 | Text flow | **Continuous scroll**, as today | Paginated two-page spreads: about as much work as everything else here combined, and it puts narration-follows-text at risk |
| D3 | Skip buttons | **Previous / next sentence** | ±15 s lands mid-word; per-word is too fine to be useful |
| D4 | Scrubber span | **Current chapter**, plain bar | Whole book as per-passage marks: unreadable at 1,000 marks, and a 10-hour bar cannot be scrubbed precisely |
| D5 | Voice in the player | **Removed**; voice lives only in Audio settings | A voice picker beside play invites switching to a voice with no audio |
| D6 | Themes | **Six**: Paper, Warm, Newsprint, Ink + **Night**, **Lamplight**; plus **Auto** | Keeping four: no true-black or low-blue-light option for night reading |
| D7 | Where a theme applies | **Whole app**, as today | Reader-only themes: panels and the global player would not match the page |

## 3. The page while reading

```
┌──────────────────────────────────────────────────────────┐
│              1984 · Part One · I        (faint)          │  running head
│                                                          │
│                    I                                     │
│          It was a bright cold day in April…              │  text column
│                                                          │
│                ( ▶  Part One · I   12 min left )         │  player pill
└──────────────────────────────────────────────────────────┘
```

- **Running head:** book title · chapter, in faint ink, centred and always
  visible. It replaces the coloured series band and `RunningChapter` band.
  On phones it shows the chapter only.
- **Text column:** today's `#reading-root`, centred, no side column. Its
  width follows the Margins setting (§6).
- **Player pill** (§5), floating at the bottom centre.
- **Return to place:** a small pill above the player, shown only while the
  narration's passage is scrolled out of view. Same behaviour as today's
  `ReturnToPlace`, new placement.

### 3.1 The bar (desktop and tablet, ≥ md)

When it is shown, a bar fades in over the running head:

`← Library` · `Contents` · `Notes` | running head | `Aa` · `Audio`

- **Shown by:** pointer within ~80px of the top edge, any scroll upward of
  more than ~40px, pressing `Esc`, or keyboard focus entering the bar (Tab
  from the top of the page). Fades in over 200ms.
- **Hidden by:** scrolling down, or 2.5s with no pointer in the top zone.
  It never hides while a panel is open, while focus is inside it, or while
  the pointer is over it.
- **Reduced motion:** no fade; it appears and disappears.
- **Touch tablets (≥ md, coarse pointer):** behave like phones (§3.2), since
  there is no hover.

### 3.2 Phone (< md) and coarse pointers

- While reading: running head (chapter only), the text, the player pill
  (bottom left, compact) and a round **menu button** (bottom right).
- **Tapping the text** (not a link, mark or selectable gesture) toggles a
  round **✕** at top right, which goes to the Library. A tap that lands on a
  passage still does what it does today (listen from here).
- **Menu button** opens a stacked menu above it:
  - Contents · `4%`
  - Notes & highlights · count
  - Themes & settings
  - Audio
  The button turns into a ✕ while the menu is open. A tap outside closes it.

### 3.3 Keyboard

`Esc` shows the bar or closes the open panel. `Space` plays/pauses when
focus is not in a field. `[` / `]` go to the previous/next chapter. `←` / `→`
skip by sentence while audio is playing. All are listed in the Aa panel's
footer. No shortcut fires while focus is in a text field or a note editor.

## 4. Panels

All three open from the bar (desktop) or the menu (phone). On desktop each is
a popover anchored under its button, at most 380px wide and 75vh tall, with
its own scroll. On phones each is a full-height `Sheet`. Opening one closes
any other.

- **Contents:** today's `ChapterNav` tree, moved inside the panel.
  - The current chapter is highlighted, and the list opens already scrolled
    to it.
  - Header: "N% through", which is `bookPosition`.
  - The chapter readiness circles show only when the book has some audio for
    the current voice.
  - The permanent left-hand `ChapterNav` column and `ContentsButton` are
    removed.
- **Notes & highlights:** today's `MarksIndex` content, unchanged, including
  Markdown export. `NotesButton`'s sheet becomes this panel.
- **Themes & settings (Aa):** §6.

## 5. Player

The player is the global one (`GlobalPlayer` in the root layout), so the
pill also appears on the Library while a book plays. One component, three
states:

| State | Pill shows |
|---|---|
| No audio for this book's voice | `🎧 Listen to this book`, which opens Audio (§7) |
| Audio ready | play/pause · chapter title · "N min left" (`chapterRemainingMs`) |
| A run is generating this book | play/pause · chapter title · "Making audio · N%" |

Clicking the pill (outside play/pause) expands it into a **card**:

- Title row: chapter title · "Chapter N of M".
- **Chapter scrubber:** a plain bar spanning the current chapter.
  - Three shades: played, made but not played, not made yet.
  - Elapsed time at the left, remaining at the right.
  - A failed passage shows as a gap with the existing failed treatment.
  - Dragging past the made region snaps to the last made point.
- **Transport:** previous chapter · previous sentence · play/pause ·
  next sentence · next chapter.
- **Chips:** speed (existing `SpeedControl`) · sleep timer (existing
  `SleepTimer`) · `Audio settings`, which opens Audio (§7).
- Collapses on `Esc`, a click outside, or the chevron.

Removed from the player: `VoiceSelector`, the Preview audition, and the
per-passage marks scrubber. `Scrubber.tsx`'s mark rendering is deleted once
nothing uses it.

### 5.1 Sentence skipping

Positions are `{ chunkIndex, offset }` (ms within a passage), and
`GeneratedAudioEngine.seek` accepts any offset, so the work is computing
sentence start times:

- **Renditions with word timings** (every Piper rendition, and any made
  since word timing shipped): a sentence starts at its first word's
  `startMs − SEEK_LEAD_MS`. Words map to sentences through the chunk's
  `sentenceOffsets`, the same join `highlight.ts` already uses.
- **Renditions without timings:** apportion the passage's measured duration
  across its sentences by character count. This is the existing fallback
  estimate in `highlight.ts`.
- **Previous sentence:** if more than 1.5s into the current sentence, go to
  its start; otherwise go to the one before. Same rule as a CD player.
- **Crossing passages:** the last sentence of passage N is followed by the
  first of N+1. If N+1 has no audio, next sentence does nothing and the
  button is disabled.
- **Reuse:** a pure function, `sentenceStarts(entry, timings | null) → ms[]`,
  in `lib/player/`, shared with the highlighter so the two cannot disagree.

No rendition, key or stored format changes. Existing audio plays as before
and needs no regeneration.

## 6. Themes & settings

### 6.1 Panel

- **Text size:** `A` / `A` (smaller / larger), stepping through
  `READING_SIZES`.
- **Auto:** on means follow the device between the chosen light theme and
  the chosen dark theme.
- **Theme tiles:** six tiles in a 3×2 grid. Each is drawn in its own colours
  with "Aa" and a name.
- **Customise** opens a second view inside the same panel. It has a back
  arrow, not a new modal.
- **Footer:** keyboard shortcuts (§3.3).

When Auto is on, picking a light tile sets the light theme and picking a
dark tile sets the dark theme. Both choices are remembered.

### 6.2 Themes

Today's four keep their names, tokens and stored values: `light` (Paper),
`warm`, `newsprint` and `dark` (Ink). Two are new:

- **Night** (`night`): true-black ground `#000`. Ink is a warm grey with
  ≥ 7:1 contrast. Rules are dim. Series colours are lightened for contrast
  on black.
- **Lamplight** (`lamplight`): dark brown ground (around `#2a2118`) with
  amber ink (around `#e8cfa4`). Narration highlight and selection come from
  the same warm family, so there's no blue light.

Each new theme is a full token block in `globals.css` (every token the
existing four define), and is added to `themeFromStorage` and the pre-paint
script. `app/__tests__/theme-tokens.test.ts` already checks that every theme
defines every token, and it will cover the new two. All token pairs used
for text must meet WCAG AA, checked by that test's contrast assertions, or
added if missing.

### 6.3 Where it is stored

- **Theme:** stays in `localStorage`, as today. The Auto flag and the
  light/dark pair are added beside it. A stored value this version doesn't
  know falls back to following the device, as today.
- **Reading settings:** stay in `user_settings`. The migration:
  - `reading_face`: `literata` | `hyperlegible` | `source-serif` | `archivo`.
    No column change; the validator widens.
  - `reading_leading`: `tight` | `standard` | `loose`. `tight` is new; the
    validator widens.
  - New columns, each with a default so existing rows are unchanged:
    `reading_margins` (`narrow` | `standard` | `wide`, default `standard`),
    `reading_justify` (boolean, default false), `reading_bold` (boolean,
    default false).
  - Applied to both `DATABASE_URL` and `DATABASE_URL_TEST`.

### 6.4 Customise

| Group | Setting | Values |
|---|---|---|
| Text | Font | Literata · Atkinson Hyperlegible · Source Serif 4 · Archivo |
| Text | Bold text | on/off: body weight 400 → 500 |
| Layout | Line spacing | Tight 1.55 · Normal 1.75 · Loose 2.0 |
| Layout | Margins | Narrow / Normal / Wide: the text column's max width (about 72 / 64 / 56ch) |
| Layout | Justify text | on/off, with `hyphens: auto` when on |
| Listening | Highlight the spoken word | on/off (existing `wordHighlight`) |
| — | Reset to defaults | restores every value in this table |

**Fonts:** Source Serif 4 is a new `next/font/google` import. Archivo is
already loaded. Both new faces are subset to Latin and use `display: swap`.
They are applied through `--reading-face` like the existing two.

## 7. Audio, until part 2

- Every route into audio opens today's `AudioStudioDrawer`:
  - the bar's **Audio** button,
  - the phone menu's **Audio** row,
  - the pill's **Listen to this book**,
  - the card's **Audio settings**.
- The `SynthesisPanel` strip above the text is removed. Its alerts move into
  the Studio, which part 2 redesigns:
  - "Another tab…", for a blocked browser
  - "This browser cannot store audio…", for an unavailable one
  - "Generating *other book*…"
- Until part 2 ships, a book's first visit still has to show that its
  browser cannot store audio. So when `local.unavailable` or
  `local.blocked` is true, the pill's "Listen" state shows the reason
  instead of the button.
- `HeadGenerate`, `FocusModeButton`/`FocusModeHost`, the export icon, the
  `TopBand` book variant's `MoreMenu`, `ThemeToggle` and `SignOutButton` are
  removed from the book page. Settings, theme and Sign out stay reachable on
  the Library. `TopBand` itself stays for the other pages.
- **Focus mode is retired.** Its stored per-book state is ignored; the key
  is left alone.

## 8. Tour

The `reader` tour is rewritten for the new anchors:

1. **The page** (`reading`): "Tap a passage that has audio to listen from
   it."
2. **The menu** (`menu`): "Contents, notes and themes. Move to the top of
   the page, or tap the page on a phone, to bring it back."
3. **Listen** (`player`): "Make this book an audiobook, then play, skip a
   sentence, change speed or set a sleep timer."

Because the bar hides, the tour pins it visible while it runs. The `library`
tour's `theme` step changes its copy to name all six themes.

## 9. Error handling and edge cases

- **No chapters, or a single chapter:** Contents still opens. The chapter
  buttons are disabled at the ends.
- **No audio at all:**
  - the pill shows Listen,
  - the sentence and chapter skips are hidden, not disabled,
  - and the card is not reachable.
- **Partly made book:** the card's scrubber stops at the made region. Next
  sentence at the edge of the made audio is disabled, with a tooltip and
  `aria-label` saying "Not made yet".
- **A different book playing:** the pill shows the playing book's title in
  place of the chapter, and its title links to that book, as the bar's title
  does today. Tapping a passage on the viewed book still hands the
  transport over (existing `PlayerBar` behaviour).
- **Bar hidden but focus inside it** (keyboard users): it stays shown.
  Hiding never removes it from the tab order; it is visually hidden only
  with opacity and pointer-events, never `display:none`.
- **Screen readers:** the bar is a `<nav aria-label="Reader">`, always in
  the accessibility tree. The pill is `aria-label`led with its state, and
  the card is a `role="dialog"` that is not modal.
- **Narrow phones (320px):** the pill drops the chapter title and keeps
  play and the time. The menu button stays at 44px.

## 10. Testing

Few tests, each on a decision (per CLAUDE.md):

1. `sentenceStarts`:
   - With timings, it returns first-word starts minus the lead.
   - Without timings, it apportions by characters.
   - Previous-sentence uses the 1.5s rule and crosses passage boundaries.
   - Pure; unit-tested.
2. **Bar visibility:** hides on scroll down, shows on scroll up and `Esc`,
   and never hides while a panel is open or focus is inside.
3. **Pill state:** one test over the three states (no audio, ready,
   generating), with the no-audio state routing to the Studio.
4. **Theme tokens:** the existing test, extended to the two new themes,
   including contrast.
5. **Reading settings:**
   - The validator accepts the new values and rejects unknown ones.
   - A migration test proves old rows read back with the defaults.
6. **auth-coverage** stays green. No new routes are planned; the
   reading-settings route only widens.

**Manual, in Chrome on localhost:**
- 1984 on desktop: bar hide/show, all three panels, the player in all
  three states (generate a few passages with Piper), sentence skip at a
  passage boundary.
- A phone-width window: menu, ✕, pill.
- Each of the six themes.

## 11. Out of scope

- The Audio Studio redesign (part 2).
- The Library and store (part 3).
- Pagination.
- Search in book. Apple has it; we have no index. It's a candidate for later.
- Bookmarks as distinct from highlights. Not requested; notes already cover
  saving a place.
