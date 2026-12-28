# Global player

The transport floats over every signed-in page except Settings, and keeps
carrying its book while the reader browses.

## Rules

- The bar is mounted once, in the root layout (`GlobalPlayer`). Client
  navigation keeps the layout, so audio survives it. A full reload still stops
  playback.
- It carries one **loaded book** (`playerStore.book`). Browsing never changes
  it. Only a click on a word, line or passage of another book's text does
  (`useListenFrom` -> `BookSession.takeOver`): the old book's position is saved,
  the bar is re-keyed to the new book, and it plays from the clicked word.
- Nothing loaded: a book page adopts its book, paused at the saved place.
- Away from the loaded book's own page the bar gains a "now playing" strip
  (cover, title, chapter) linking back to it.
- Hidden on `/settings`, and on `/`, `/try`, `/signin`, which have their own
  bar or none.

## Page vs transport

A book page can show a book the transport is not carrying. `BookSession`
(wrapping the page) gives it the saved place, its own entries and voice.
`usePagePlayer(selector)` reads the transport when it carries this page's
book, the saved place otherwise; the highlight, running head, chapter
progress and finish panel go through it. The word underline and the Studio's
voice and "clear audio" also check which book is carried.

Entries (what audio exists) live in `playerStore.entries` while the transport
carries the book, in `BookSession` otherwise. Held-audio changes are
broadcast on a window event so the page's and the transport's
`LocalAudioProvider` stay in step.

## Not done

Playback resuming after a full reload, and a queue.
