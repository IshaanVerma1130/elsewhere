/**
 * What /changelog shows: one entry per release, newest first.
 *
 * Written for a reader of the site, in plain words about what they can do
 * now. RELEASES.md is the other record, for the operator: migrations,
 * storage keys and how to switch back. Only two kinds: something a reader
 * can now do (`new`) and something that was broken and is not (`fixed`).
 * Polish, wording, speed and styling are left out, and a release that
 * held only those has no entry. `**bold**` in a line is shown bold. A release PR adds the entry here
 * (RELEASES.md, "Cutting a release"); a test fails if the newest entry and
 * package.json disagree.
 */
export type ChangeKind = 'new' | 'fixed'

export interface Release {
  /** Without the `v`: `0.6.0`. Matches package.json and the git tag `v0.6.0`. */
  version: string
  /** ISO date the release was cut. */
  date: string
  title: string
  /** One or two sentences: what this release is. */
  summary: string
  changes: Partial<Record<ChangeKind, string[]>>
}

export const KIND_LABEL: Record<ChangeKind, string> = {
  new: 'New',
  fixed: 'Fixed',
}

export const RELEASES: Release[] = [
  {
    version: '0.17.1',
    date: '2026-12-22',
    title: 'Link previews, and iPad voices',
    summary: 'Links to Elsewhere show a preview again, and the graphics-card voices are paused on iPad.',
    changes: {
      fixed: [
        'A link to Elsewhere shared in **WhatsApp** showed no preview card. It does now.',
        'The **graphics-card voices** are no longer offered on **iPad**, where they had never been shown to work. Choose a voice marked CPU there.',
      ],
    },
  },
  {
    version: '0.17.0',
    date: '2026-12-11',
    title: 'Any speed you like',
    summary: 'Listen at 1.75×, or pick your own speed on a slider.',
    changes: {
      new: [
        'The speed list now offers **1.75×**.',
        '**Custom speed:** choose Custom… under the speeds to set any speed from 0.5× to 3× on a slider. Each book remembers its own.',
      ],
    },
  },
  {
    version: '0.16.2',
    date: '2026-12-06',
    title: 'Poems read as poems',
    summary: 'Poems and letters that some books store like program code are now shown as text.',
    changes: {
      fixed: [
        'Poems and letters in some books, many from Project Gutenberg, were shown in a **code box** with stray coloured words, pushed to the right. They now read as text, with their line breaks kept.',
      ],
    },
  },
  {
    version: '0.16.1',
    date: '2026-12-03',
    title: 'Other languages keep their own words',
    summary: 'Voices in other languages are no longer handed English words for numbers and abbreviations.',
    changes: {
      fixed: [
        'Voices in **languages other than English** are given numbers and abbreviations as written. They were handed English words in their place.',
        'Audio already made is not remade. For a book part-narrated in one of these voices, delete its audio and generate again to make it even.',
      ],
    },
  },
  {
    version: '0.16.0',
    date: '2026-11-28',
    title: 'Graphics-card voices on iPad',
    summary: 'The ten graphics-card voices are now offered on iPad.',
    changes: {
      new: ['The ten **graphics-card voices** are now offered on **iPad** (iPadOS 26 or later).'],
    },
  },
  {
    version: '0.15.2',
    date: '2026-11-27',
    title: 'Security fixes',
    summary: 'Closes security holes in how book pictures are shown and in sign-in, and updates the web framework.',
    changes: {
      fixed: [
        'A picture or text taken from a book file can no longer run code on the site.',
        'Sign-in links can only bring you back to a page on this site, and the check against automated sign-ins can no longer be skipped.',
        'The web framework is updated, closing weaknesses published for the older version.',
      ],
    },
  },
  {
    version: '0.15.1',
    date: '2026-11-24',
    title: 'Safari named for the graphics-card voices',
    summary: 'The ten graphics-card voices are listed as working in Safari too, in the changelog, the FAQ and the message shown without WebGPU.',
    changes: {
      fixed: [
        'The ten graphics-card voices work in Safari 26 and later. The changelog, the FAQ and the message you get without WebGPU named only Chrome and Edge; they now name Safari too.',
      ],
    },
  },
  {
    version: '0.15.0',
    date: '2026-11-18',
    title: 'The Store tells you when Gutenberg is down',
    summary: 'The Store notices by itself when Project Gutenberg stops answering, and the home page shows the price you will be charged.',
    changes: {
      new: [
        'When Project Gutenberg stops answering, the Store says so on its own, and the notice goes away when Gutenberg is back.',
      ],
      fixed: [
        'The Member price on the home page is the price you are charged in your country, as on the pricing page, instead of the US price for everyone.',
      ],
    },
  },
  {
    version: '0.14.0',
    date: '2026-11-18',
    title: 'Member for $6 a month',
    summary: 'Member now costs $6 a month or $60 a year, and the Store says so when Project Gutenberg is down.',
    changes: {
      new: [
        'Member costs **$6 a month, or $60 a year**, down from $10 and $100. Two months are still free on the yearly plan.',
        'When Project Gutenberg is down, every Store page says so, and that books cannot be added until it is back. Your Library is not affected.',
      ],
      fixed: [
        '“See every reading list” on the home page no longer sits against the subject buttons above it.',
      ],
    },
  },
  {
    version: '0.13.0',
    date: '2026-11-18',
    title: 'Ten new voices, and narration in 24 languages',
    summary:
      'Ten new voices that generate on your computer’s graphics card, 54 more voices in 23 other languages, and the word being spoken underlined in all of them.',
    changes: {
      new: [
        'Ten new English voices (Freya, Marta, Theo and seven more) that generate on a computer’s graphics card, in Chrome, Edge or Safari 26 or later, with WebGPU. The first time downloads a 400 MB model. Each voice in the list is marked CPU or GPU.',
        '54 more voices in 23 other languages (and four more in English). The Audio Studio offers the voices for your book’s language, and every voice has a Preview button.',
        'The word being spoken is underlined in the new voices too.',
        'Trading terms such as currency pairs, BOJ, YoY and 12.4M are read the way a trader says them.',
      ],
      fixed: [
        'The “paused while you were away” note in the Audio Studio goes away once narration has resumed, instead of staying for the whole run.',
      ],
    },
  },
  {
    version: '0.12.7',
    date: '2026-11-16',
    title: 'Whole-book M4B download',
    summary: 'Download M4B no longer offers a partial book right after generation finishes.',
    changes: {
      fixed: [
        'Downloading the M4B of a cloud book the moment generation finishes no longer warns that only part of the book has audio.',
      ],
    },
  },
  {
    version: '0.12.6',
    date: '2026-11-16',
    title: 'Underline across passages',
    summary: 'The word underline keeps going when narration moves into the next passage.',
    changes: {
      fixed: [
        'While audio is still being generated, the word underline no longer disappears for about ten seconds when narration reaches the next passage.',
      ],
    },
  },
  {
    version: '0.12.5',
    date: '2026-11-16',
    title: 'Underline from the first word',
    summary: 'Press play the moment the first passage finishes and the word underline keeps up.',
    changes: {
      fixed: [
        'While audio is still being generated, the word underline no longer starts about ten seconds late on the first passage.',
      ],
    },
  },
  {
    version: '0.12.4',
    date: '2026-11-15',
    title: 'Better lock-screen controls',
    summary: 'The lock screen shows the chapter you are in, and its buttons move a line at a time.',
    changes: {
      fixed: [
        'On the lock screen, previous and next now move back or ahead a line instead of 10 seconds.',
        'The time on the lock screen keeps its place after a skip instead of going back to 0:00.',
        'The lock screen now shows the current chapter, with the book and author beneath it.',
      ],
    },
  },
  {
    version: '0.12.3',
    date: '2026-11-15',
    title: 'Corrected copy on narration',
    summary: 'The FAQ, comparison table and format pages now say what narration reads: formulas.',
    changes: {
      fixed: [
        'Corrected the FAQ, comparison table and format pages: narration reads formulas aloud, and tables and code keep their layout but are not narrated.',
      ],
    },
  },
  {
    version: '0.12.2',
    date: '2026-11-15',
    title: 'A header that fits, and a YouTube channel',
    summary: 'The home page header no longer crowds at in-between window widths, and the footer links our YouTube channel.',
    changes: {
      fixed: [
        'The **home page header** no longer runs the logo into the first link on a tablet or a narrow laptop window: it shows every link when there is room and tucks them behind the menu button when there is not.',
      ],
      new: ['Find us on **YouTube** too, linked from the footer.'],
    },
  },
  {
    version: '0.12.0',
    date: '2026-11-13',
    title: 'Narration that reads like a person',
    summary:
      'Formulas, numbers, capitals and initialisms are now read aloud the way you would say them. Audio you have already made is unchanged.',
    changes: {
      new: [
        '**Formulas are read as formulas.** A fraction, a square root or a power in an EPUB is spoken as one: "x equals the fraction with numerator negative b plus or minus the square root of b squared minus 4 a c, and denominator 2 a".',
        '**Years, money and times in words.** 1879 is "eighteen seventy-nine", $1.50 is "one dollar and fifty cents", 9:05 is "nine oh five", and ranges, dates, fractions and percentages are read as what they are.',
      ],
      fixed: [
        'A short word in capitals, like **WIN**, is said as the word, not spelt out letter by letter.',
        'An initialism such as **EMA** is said as its letters every time, including before a slash or at the end of a sentence.',
        '"No. 5" and "Jan. 5" no longer break the sentence at the full stop.',
      ],
    },
  },
  {
    version: '0.11.1',
    date: '2026-11-13',
    title: 'Popover on the line you tapped',
    summary: 'Tapping a highlight opens its popover where you tapped, even when the highlight is long.',
    changes: {
      fixed: [
        'Tapping a **long highlight** opens its popover on the line you tapped, not at the top of the whole highlight.',
      ],
    },
  },
  {
    version: '0.11.0',
    date: '2026-11-13',
    title: 'Reading lists and a way in to the Store',
    summary: "The Store gains Project Gutenberg's reading lists and twelve more genres, and the home page now leads to it.",
    changes: {
      new: [
        "**Reading lists**: Project Gutenberg's own shelves, from animals and crime to wars and science, each opening as a Store search.",
        'Twelve more **genres**, including mathematics, economics, chemistry and fashion.',
        'A **Store** link in the home page header, and a section that leads to the reading lists.',
        'Each book in the Store links to its **Project Gutenberg page**.',
      ],
      fixed: ["A Project Gutenberg book's closing **licence** is no longer narrated as its last chapter."],
    },
  },
  {
    version: '0.10.3',
    date: '2026-11-13',
    title: 'Popover on the line you tapped',
    summary: 'Tapping a highlight opens its popover where you tapped, even when the highlight is long.',
    changes: {
      fixed: [
        'Tapping a **long highlight** opens its popover on the line you tapped, not at the top of the whole highlight.',
      ],
    },
  },
  {
    version: '0.10.2',
    date: '2026-11-13',
    title: 'Play from the word you tapped',
    summary: 'Listening from a highlight starts where you tapped, and its popover offers the same Play from here as the text.',
    changes: {
      fixed: [
        'Tapping a word **inside a highlight** and pressing play now starts from that word, not the highlight\'s first word.',
        'The highlight popover shows the usual **Play from here**: above it on a computer, at the word on a phone.',
      ],
    },
  },
  {
    version: '0.10.1',
    date: '2026-11-12',
    title: 'Notes in spreads, steadier highlights',
    summary: 'Notes can be opened in the two-page view, panels stop dimming your highlights, and widening a nearly finished audiobook is quick.',
    changes: {
      fixed: [
        'In the **two-page and one-page view** a note now has its marker beside the column it belongs to, so you can open it, as in Scroll.',
        'Opening Audio or a note no longer **dims the page**, which hid highlights on dark themes.',
        'Widening the range of a nearly finished audiobook no longer sits on **"working out how long"** for minutes.',
      ],
    },
  },
  {
    version: '0.10.0',
    date: '2026-11-12',
    title: 'PDFs read properly',
    summary: 'PDFs are no longer a beta: they read in the right order, with headings, notes, pictures and real chapters, and code is in colour.',
    changes: {
      new: [
        'A PDF now opens with **real chapters** from its contents, and you can **go to a printed page** from the page indicator.',
        'You can choose **where narration starts and ends**, and a book\'s opening pages are folded under one entry in Contents.',
        'PDFs keep their **columns in order**, drop running heads and page numbers, and mend paragraphs across columns and pages.',
        'PDFs show their **headings, lists, bold and italic, footnotes, pictures, tables and equations**.',
        '**Code** in your books is coloured and boxed.',
      ],
      fixed: [
        'Missing letters and broken lines in some PDFs, and a drop cap that stuck to the heading above it, are fixed for books you add from now on.',
      ],
    },
  },
  {
    version: '0.9.1',
    date: '2026-11-09',
    title: 'Cleaner titles, ordered genres',
    summary: 'Book titles lose a stray marker, the Store lists its genres A to Z, and the logo takes you home.',
    changes: {
      fixed: [
        'About 4,800 books showed a stray **$b** in their title, such as Peter Pan. It is gone.',
      ],
    },
  },
  {
    version: '0.9.0',
    date: '2026-11-09',
    title: 'Read along, and keep the audiobook',
    summary:
      'The home page now leads with what Elsewhere does best, says plainly what it does not do, and a new guide shows where to find DRM-free ebooks.',
    changes: {
      new: [
        'A guide to **where to find DRM-free ebooks**, for books that will not open because they are locked to a store.',
        'A section on the home page for **exporting a finished book as one M4B audiobook** with chapter markers.',
        'A short note on the home page that says **what Elsewhere is not**: DRM-free books only, English voices, an AI voice and not a human narrator.',
        'The home page, its search and share text, and the new sections are also in French, German, Spanish and Chinese.',
      ],
      fixed: ['The **Start free** button on the home page fits on one line on a desktop window.'],
    },
  },
  {
    version: '0.8.1',
    date: '2026-11-09',
    title: 'Big books and equations',
    summary:
      'Books with very long chapters and textbook equations now upload whole, pictures go up faster, and a book opens where you left off.',
    changes: {
      fixed: [
        'A book with one chapter over a megabyte, such as a dictionary, **now uploads**; it reads as several chapters instead of failing.',
        'Equations and diagrams stored as **SVG** are kept, where before they were left out.',
        'Leaving a book while it is being read aloud, then coming back, **opens it on the page being narrated**, not the first page.',
        'The header on the home page **fits on a tablet** in a narrow window.',
      ],
    },
  },
  {
    version: '0.8.0',
    date: '2026-11-06',
    title: 'Found in your language',
    summary:
      'The home page, the sample, pricing and the format pages now have their own addresses in French, German, Spanish and Chinese, and there are new guides, comparisons and author pages.',
    changes: {
      new: [
        'The home page, the sample, pricing and the format pages answer at **/fr, /de, /es and /zh**, so a search in those languages can find them.',
        'Two guides: **convert an EPUB to an audiobook in your browser**, and **make an M4B audiobook from an EPUB**.',
        'Comparisons of Elsewhere with **Speechify, NaturalReader, ReadLoudly and SublimeRead**, every claim about them linked to the page it came from.',
        'Pages for eight authors in the Store, from Jane Austen to Bram Stoker, and two short reading lists: **gothic classics** and **short classics**.',
        'Find us on **X, LinkedIn, Instagram and Reddit**, linked from the footer.',
      ],
      fixed: [
        'A Store book that does not exist now says so, instead of opening an empty page that reported success.',
      ],
    },
  },
  {
    version: '0.7.1',
    date: '2026-11-05',
    title: 'A tidier language row',
    summary: 'The language picker in the profile menu now sits beside its label.',
    changes: {
      fixed: [
        'In the **profile menu**, the language picker shares a line with its label, and its list opens over the rows below instead of pushing them down.',
      ],
    },
  },
  {
    version: '0.7.0',
    date: '2026-11-05',
    title: 'Elsewhere in five languages',
    summary:
      'The whole app now speaks **English, French, German, Spanish and Chinese**. Pick yours in Settings, the profile menu or the footer.',
    changes: {
      new: [
        '**The interface in French, German, Spanish and Simplified Chinese**: the home page, the library, the store, the reader, the player, the Studio, your account and Settings.',
        'A **language picker** in Settings, in the profile menu and in the footer. Your choice is remembered in this browser, and a first visit follows the language your browser asks for.',
      ],
    },
  },
  {
    version: '0.6.0',
    date: '2026-11-04',
    title: 'A changelog, and a menu for your phone',
    summary:
      'There is now a **changelog**, the header’s links open from a **menu on a phone**, and the home and account pages get a round of fixes.',
    changes: {
      new: [
        '**A changelog page** with each release, its date and what changed, linked from the header and the footer. The footer shows the version you are on.',
        'A **menu on phones** for the header’s links: Pricing, FAQ, Changelog, Try it, Formats and Sign in.',
        'The home page shows a **laptop, a tablet and a phone**, and the systems each one runs on.',
        'Every email the app sends has a **formatted version** as well as plain text.',
        'The account page says when your **saved card has expired**.',
      ],
      fixed: [
        'Deleting your account **asks first**, and says when it is done.',
        'The billing portal opens in a new tab and refreshes when you come back.',
        'The highlight colour bar shows on both Paper and Ink.',
        'The sign-in headline and brand stay above the drifting books.',
        'The header on public pages no longer wiggles on phones.',
        'A failed load of the payment script no longer breaks the home page.',
      ],
    },
  },
  {
    version: '0.5.0',
    date: '2026-11-04',
    title: 'A new home page, in green',
    summary:
      'The home page is rebuilt from the app’s own material, the house colour moves from red to bottle green and charcoal, and Members can change plan on their own.',
    changes: {
      new: [
        'An **opened cloth-bound book** stays beside the story on the home page and turns to the matching spread as you scroll.',
        'The voices section plays the app’s own audition clips.',
        'The page closes on a shelf of real covers above a wall of sound.',
        'Members can **switch between monthly and yearly billing** from their account.',
        'A **support page**, and a way to **ask for a refund** from your account.',
      ],
      fixed: [
        '$0 transactions no longer appear in your payment list.',
        'The plan-switch sheet stays on the plan it was opened for.',
      ],
    },
  },
  {
    version: '0.4.0',
    date: '2026-11-03',
    title: 'Sign-up opens, and Member',
    summary:
      'Anyone can sign in with Google, there is a Member plan, and narration is measured in hours rather than passages.',
    changes: {
      new: [
        '**Public sign-up.**',
        '**The Member plan**, billed through Paddle: unlimited books and narration.',
        '**Bookmarks.**',
        'Cloud audio for Members, with a storage band that shows how full it is.',
        'Notices by mail before a lapsed Member’s cloud audio is removed.',
        'Feedback by mail from inside the app.',
      ],
    },
  },
  {
    version: '0.3.0',
    date: '2026-10-20',
    title: 'Elsewhere',
    summary:
      'The app gets its name and one design language, Clothbound Edition: every book is a bound edition in its own cloth.',
    changes: {
      new: [
        '**MOBI, AZW3, FB2, PDF (Beta) and CBZ** open alongside EPUB.',
        'A Pages view, a two-column spread, beside Scroll.',
        'Books keep their own formatting in the reader.',
        'A ribbon marks where you stopped.',
      ],
    },
  },
  {
    version: '0.2.0',
    date: '2026-10-13',
    title: 'The reader redesign',
    summary: 'The text comes first: the bar hides while you read, and everything else opens as a panel.',
    changes: {
      new: [
        'Contents, Notes and Themes & settings open as panels.',
        'Six themes, plus Auto.',
        'The player is a pill with a chapter scrubber and sentence skips.',
      ],
    },
  },
  {
    version: '0.1.0',
    date: '2026-10-13',
    title: 'The first release',
    summary: 'The app as it first went live, before the redesign.',
    changes: {
      new: [
        'Read EPUB books in your browser with a chapter column beside the text.',
        'The Audio Studio status strip above the text.',
        'A full-width player with its own voice picker.',
      ],
    },
  },
]

/** The release the site is running. */
export const CURRENT_VERSION = RELEASES[0].version

/** `0.6.0` → `v0-6-0`: a URL fragment, since a dot in one reads as a class selector. */
export const releaseId = (version: string) => `v${version.replaceAll('.', '-')}`
