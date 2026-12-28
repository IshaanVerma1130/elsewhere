# What this is, and who it is for

A brief for anyone designing the interface. It describes the product,
the people who use it, the constraints that are not negotiable, and the
moments where the design does most of its work. Brought up to date on
5 November 2026 (release 0.7.2: public sign-up, the Member plan, the
interface in five languages); DESIGN.md records the visual system as
built.

---

## 1. In one paragraph

You own ebooks. Almost none of them have an audiobook, and the ones
that do want you to buy the book a second time. This turns an EPUB you
already own into an audiobook you can **read along with** — the text on
screen, the narration in your ears, the line you are hearing lit as it
is spoken. The narration is generated **on your own device**, by a
speech model running in your browser. No per-book charge, no queue, and
the text is never sent to a speech service. It works on a phone, a tablet
or a computer. The audio stays in your browser unless you choose to keep
a book's audio in the cloud.

---

## 2. The problem, concretely

- **Audiobooks are a second purchase.** An ebook and its audiobook are
  separate products at separate prices, and syncing between them
  (Kindle + Audible) requires owning both.
- **Most books have no audiobook at all.** Backlist, technical,
  academic, small-press, foreign-language and public-domain titles
  mostly never get recorded. The long tail is the majority of what
  people actually own.
- **Existing text-to-speech readers force a bad trade.** Either you
  upload your library to a cloud service and pay per minute, or you get
  a robotic system voice with no sense of where you are in the text.
- **Reading along is rare and valuable.** Seeing the words while
  hearing them is how a lot of people read fastest — and for some it is
  the only comfortable way to read at all. Almost nothing offers it
  outside children's books.

---

## 3. Who uses it

Four groups, in rough order of how much the product is shaped around
them:

**The person with a library and a commute.** Hundreds of ebooks, a
daily walk or drive, and no interest in re-buying anything. They want
to start a book at a desk and continue it in their ears.

**The person who reads better with both.** Dyslexia, ADHD, English as a
second language, or simply a mind that wanders on a silent page.
Following the highlighted line keeps them in the text. This group cares
about the read-along more than the audio.

**The person for whom reading is tiring.** Low vision, migraine, eye
strain, a long illness. They are not choosing audio for convenience.

**The student or researcher.** A textbook, a paper collection, a
document nobody would ever record. They skim, jump, annotate, and
listen to the parts that need patience.

What unites them: **they already own the book.** This is not a
catalogue and never will be. Nobody arrives looking for something to
read.

---

## 4. How it actually works

This shapes the interface more than any preference would, so it is
worth understanding before drawing anything.

1. **You add a book.** EPUB, MOBI, AZW3, FB2, PDF (Beta), CBZ or CBR. It is
   parsed in the browser — chapters, headings, images, the book's own
   formatting. The cleaned text and formatting are stored on the server
   so your library, your place, your highlights and your bookmarks follow
   you between devices. The file itself is not kept. Only DRM-free files
   open: a book bought in the Kindle store is locked to Amazon.
2. **You press generate.** The first time you use a voice on a device, a
   **voice model downloads** to that browser (usually about 63 MB; 400 MB
   for the ten graphics-card voices). Then it synthesises the book passage
   by passage on the device's processor, or its graphics card for those ten
   voices. It works on phones as well as computers; the ten need a computer.
3. **The audio stays in your browser** by default. Clearing site data
   deletes it; **export is the escape hatch**, and the interface has to
   make that honest rather than frightening. A reader can instead move a
   book's audio to the cloud, which is capped per plan.
4. **You read along.** Playback lights the sentence being spoken and
   underlines the word. Click any passage to listen from there.

### What follows from this, for a designer

- **Generation is a long, visible act, not a spinner.** A full-length
  book takes tens of minutes (a 27,000-word book took 13 on the owner's computer) and the person may be watching. It starts at
  the passage on screen, so listening can begin within a minute.
- **The first run has a download in it.** That has to be explained before
  it starts, not after.
- **Nothing is instant, and nothing is lost.** Every state — preparing,
  making, paused, ready — is something the person may walk away from and
  come back to.
- **Limits are part of the product.** Free has 5 books at a time, 20
  hours of narration a month and 1 GB of cloud audio. Member ($6 a month,
  or $60 a year) has unlimited books and narration and 20 GB. Voices,
  formats and export are the same on both. A limit must say which one it
  is and what to do next. See PRODUCT.md.

---

## 5. What exists today

Working, and worth designing around rather than redesigning away:

**The library.** A shelf of covers at one scale, each book bound in a
cloth taken from its cover, in tabs: Reading, Not started, Finished, All,
Want to read. A book you have started says *Continue — Chapter 4, 12 min
left*, not a percentage.

**The reader.** The book's own structure and formatting, not ours:
headings, figures, tables, notes, verse; footnotes open beside their
marker and formulas are drawn from the book's own MathML. Three views:
Scroll, one page at a time, and a two-page spread on larger screens. The
bar hides while you read. Contents, Notes, Bookmarks and Themes &
settings are panels. Six themes plus Auto, four typefaces.

**Read-along.** The spoken sentence is lit and the spoken word is
underlined, painted over the book's own markup so nothing moves.

**The player.** A pill that opens a card: a chapter scrubber, sentence and
chapter skips, speed, a sleep timer and audio settings. 75 voices in
24 languages. A phone's lock screen and a car's display show the book and
chapter, and their buttons work.

**Spoken formulas.** A formula is read as the sentence it is, in its
place in the text.

**Losing your place, and finding it.** The reader reopens where you left
off. Scroll away while listening and a way back to the narration appears.
A bookmark marks the first word on screen. Position survives a reload, a
voice change, a closed tab, a different day.

**Highlights and notes.** Five colours, an underline, and a note, in the
vocabulary readers already have from Apple Books.

**The Store.** Free Project Gutenberg books, in shelves with search and
filters, added to the library in one tap.

**Export.** An M4B audiobook with chapters, and your notes as PDF or
Markdown. Your audiobook leaves with you.

**Five languages.** The interface is in English, French, German, Spanish
and Simplified Chinese, chosen in Settings, the profile menu or the
footer. The translations are machine-made and have not had a native read.
A book in another language is narrated by a voice for its language when
there is one (24 languages), with numbers and abbreviations read as written.

**Plans and account.** A pricing page, a profile menu with a generated
bookplate, plan and usage meters, billing through Paddle with a portal to
switch between monthly and yearly, a support page and a way to ask for a
refund. A sample at `/try` plays a real book before anyone is asked for
anything. `/changelog` lists each release.

---

## 6. The visual language already in place

DESIGN.md is the source of truth and records it as built. In short:

**The world is Clothbound Edition.** Every book is a bound edition in its
own cloth; the silk ribbon marks the place, and the house colour is
bottle green on light grounds and charcoal on dark ones; Literata carries all the text and
Archivo the numerals. Colour is never the only carrier of meaning: every
coded state also prints a word.

**Paper and ink.** Six grounds — Paper, Warm, Newsprint, Ink, Night and
Lamplight — plus Auto, which the reader calls *reading grounds* rather
than modes. Both light and dark are designed, not inverted.

**The product does not print its own chapter title above the book's.**
The book already contains its headings; printing ours too showed the
same words twice.

---

## 7. What the product is not

- **Not a catalogue to buy from.** The Store holds free public-domain
  books, but everything else begins with a file the person already has.
- **Not a piracy tool.** The terms require you to own what you upload,
  and the interface should feel like a private shelf, not a library of
  everything. Kindle-store books do not open at all, and nothing here
  explains how to change that.
- **Not a per-minute cloud service.** Narration is made on the reader's
  device, with no per-minute charge and no queue behind other users' jobs.
  The free plan caps narration at 20 hours a month; Member lifts that cap
  and adds room for books and cloud audio. Export is never gated.
- **Not a place that hides its limits.** Nothing is deleted without
  warning, and audio saved in a browser is never touched.

---

## 8. Where the design can earn its keep

This is the part worth the most attention. The mechanics work. What
turns a working tool into something people keep using is the texture
around it.

**The long wait.** Generating a book is the longest moment in the
product. What does someone watch? Is there something to read, a sense of
the book being built? Can they start listening to chapter one while
chapter nine is still being made — and does the interface make that
obvious? The Studio shows one state at a time and the dock folds to a
ring, but this is still where the product is most tested.

**The first run.** A stranger arrives with no books. The tours and the
Store exist; the question is whether the first ten minutes end with a
book open and a voice playing.

**The voice download.** A one-time download (usually about 63 MB, 400 MB for the graphics-card voices) that makes
everything else possible. Explained honestly it is reassuring — *this is
the part where your device takes over* — and explained badly it looks
like a stall.

**The escape hatch.** Audio lives in the browser. Telling someone that
without frightening them, and making export feel like insurance rather
than a chore, is a genuine writing and design problem.

**The wall.** A reader who reaches a limit, or whose membership has
lapsed, is at the most delicate moment in the product. The message has to
be plain, say what is safe, and give a way forward.

**Finishing a book.** Somebody just spent nine hours with a book. A
Finished sheet marks it; whether it feels like an ending is open.

**The small, specific things.** The product already has a few — a
passage's bar joining across paragraphs, *12 min left* instead of a
percentage, the ribbon. It should have more of them, and they should come
from *this* subject: books, margins, paper, the act of keeping your place.
Not from a component library.

---

## 9. Constraints that are not style choices

A mockup that breaks these describes a different product.

1. **Colour is never the sole carrier of state.** Always a word too.
2. **Generation must work on a phone.** The voices run there; do not
   design a flow that only a desktop can finish.
3. **Audio in the browser is local and losable.** Never imply it is
   backed up. Cloud audio is a separate, capped choice.
4. **The reading surface belongs to the book**, not to us. Our chrome
   sits around and outside the measure.
5. **Every feature must be reachable on a phone**, even where generating
   is not — a reader on a train needs playback, position, marks and the
   contents.
6. **Accessible by construction:** visible focus, real controls, an
   accessible name on every icon, both grounds legible.
7. **Nothing brags about AI.** The model is plumbing. The subject is the
   book.
8. **Words must survive translation.** The interface ships in five
   languages, and German and French run long. Do not size a label, a
   button or a meter to the English word, and do not draw text into an
   image.
9. **Never say "private" or "never leaves your device".** The voice is
   made on the device, but the book's text and any cloud audio are kept
   with the account so they sync. Say that.
