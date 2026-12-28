/**
 * The Store's hand-written pages: a page for an author and a page for a
 * short list, each with copy a person wrote, so a search result has
 * something to say beyond a grid of covers. English only, like the guides.
 *
 * Only authors and lists someone has written real copy for belong here; a
 * page with nothing to say is the thin content a search engine discounts, so
 * there is no generated page for the other 75,000 books' authors.
 *
 * `surname` is how an author is matched in the catalogue: Gutendex's search
 * is by words, so the shelf keeps only books whose author list holds it.
 * `bookIds` are Project Gutenberg numbers, each one checked to open in the
 * Store; a book the Store would not list drops out of a list quietly.
 */

export interface StoreAuthor {
  slug: string
  /** As a reader writes it, and as the catalogue spells it. */
  name: string
  surname: string
  years: string
  /** One sentence, for the description and the card. */
  summary: string
  paragraphs: string[]
}

export const AUTHORS: StoreAuthor[] = [
  {
    slug: 'jane-austen',
    name: 'Jane Austen',
    surname: 'Austen',
    years: '1775–1817',
    summary: 'The English novelist of Pride and Prejudice and Emma, free to read and listen to.',
    paragraphs: [
      'Jane Austen wrote six finished novels about the lives of country families in England: Sense and Sensibility (1811), Pride and Prejudice (1813), Mansfield Park (1814), Emma (1815), and, published after her death, Northanger Abbey and Persuasion. Her books came out anonymously, the title page of the first saying only “By a Lady”.',
      'Her subject is the marriage market and the manners around it, treated with a dry wit that keeps the books readable two centuries on. Dialogue carries a great deal of the story, which suits listening as well as reading.',
    ],
  },
  {
    slug: 'charles-dickens',
    name: 'Charles Dickens',
    surname: 'Dickens',
    years: '1812–1870',
    summary: 'The Victorian novelist of A Christmas Carol and A Tale of Two Cities.',
    paragraphs: [
      'Charles Dickens published most of his novels in monthly or weekly instalments, which shaped their long, crowded plots and their cliffhangers. Oliver Twist, David Copperfield, Bleak House, Great Expectations and A Tale of Two Cities (1859) are among the best known; A Christmas Carol (1843) is a short book that can be heard in an afternoon.',
      'He also edited magazines and gave public readings of his own work, so his prose was written to be heard. That makes his books a natural fit for narration.',
    ],
  },
  {
    slug: 'mary-shelley',
    name: 'Mary Shelley',
    surname: 'Shelley',
    years: '1797–1851',
    summary: 'The author of Frankenstein, written when she was nineteen and published when she was twenty.',
    paragraphs: [
      'Mary Shelley began Frankenstein; or, The Modern Prometheus in the summer of 1816 near Lake Geneva, where a ghost-story game among friends set the idea going. It was published anonymously in 1818, when she was twenty, and is often called the first science fiction novel.',
      'She was the daughter of the writer Mary Wollstonecraft and the philosopher William Godwin, and the wife of the poet Percy Bysshe Shelley. She went on to write more novels, including The Last Man (1826).',
    ],
  },
  {
    slug: 'arthur-conan-doyle',
    name: 'Arthur Conan Doyle',
    surname: 'Doyle',
    years: '1859–1930',
    summary: 'The creator of Sherlock Holmes, from The Adventures of Sherlock Holmes to The Hound of the Baskervilles.',
    paragraphs: [
      'Arthur Conan Doyle was a Scottish doctor who turned to writing. Sherlock Holmes first appeared in A Study in Scarlet (1887), and the short stories collected in The Adventures of Sherlock Holmes made the detective famous. The Hound of the Baskervilles was serialised in 1901 and 1902.',
      'The short stories each stand alone and run about the length of a sitting, which makes them easy to listen to one at a time. Doyle also wrote historical novels and the adventure The Lost World (1912).',
    ],
  },
  {
    slug: 'mark-twain',
    name: 'Mark Twain',
    surname: 'Twain',
    years: '1835–1910',
    summary: 'The American humorist behind Tom Sawyer and Adventures of Huckleberry Finn.',
    paragraphs: [
      'Mark Twain was the pen name of Samuel Langhorne Clemens, who grew up in Missouri on the Mississippi and took the name from a riverboat call for the depth of the water. The Adventures of Tom Sawyer appeared in 1876 and Adventures of Huckleberry Finn in 1884 in Britain and 1885 in the United States.',
      'Twain wrote in the way people spoke along the river, in dialect and with a comic timing that comes through well when read aloud.',
    ],
  },
  {
    slug: 'edgar-allan-poe',
    name: 'Edgar Allan Poe',
    surname: 'Poe',
    years: '1809–1849',
    summary: 'The American poet and storyteller of The Raven and The Fall of the House of Usher.',
    paragraphs: [
      'Edgar Allan Poe wrote poems and short tales of horror and the macabre, among them “The Raven” (1845), “The Fall of the House of Usher” (1839) and “The Masque of the Red Death” (1842). “The Murders in the Rue Morgue” (1841) is often named as an early detective story.',
      'Most of his tales run to a few thousand words, so each can be read or heard in a single sitting, and his poems rely on sound and rhythm.',
    ],
  },
  {
    slug: 'oscar-wilde',
    name: 'Oscar Wilde',
    surname: 'Wilde',
    years: '1854–1900',
    summary: 'The Irish writer of The Picture of Dorian Gray and The Importance of Being Earnest.',
    paragraphs: [
      'Oscar Wilde wrote a single novel, The Picture of Dorian Gray, first published in a magazine in 1890 and as a book in 1891. His comedies, above all The Importance of Being Earnest (first performed in 1895), are built from quick, quotable dialogue.',
      'He also wrote fairy tales and essays. The plays are short and made of speech, which is why they work so well spoken aloud.',
    ],
  },
  {
    slug: 'bram-stoker',
    name: 'Bram Stoker',
    surname: 'Stoker',
    years: '1847–1912',
    summary: 'The Irish author of Dracula.',
    paragraphs: [
      'Bram Stoker was an Irish writer who spent much of his working life as business manager of the Lyceum Theatre in London. Dracula (1897) is told through diaries, letters and newspaper cuttings, which gives the story its sense of documents being gathered against the clock.',
    ],
  },
]

export const findAuthor = (slug: string) => AUTHORS.find((a) => a.slug === slug)

/** An author's page, when there is one, for a name as the catalogue writes it ("Jane Austen"). */
export function authorPathFor(name: string): string | null {
  const hit = AUTHORS.find((a) => a.name.toLowerCase() === name.trim().toLowerCase())
  return hit ? `/store/author/${hit.slug}` : null
}

export interface StoreList {
  slug: string
  title: string
  description: string
  intro: string[]
  bookIds: number[]
}

export const LISTS: StoreList[] = [
  {
    slug: 'gothic-classics',
    title: 'Gothic classics to read and listen to',
    description:
      'Eight gothic and horror classics from Project Gutenberg, from Frankenstein and Dracula to Wuthering Heights, free to read and narrate.',
    intro: [
      'Gothic fiction is built on atmosphere: old houses, secrets and dread. These eight are among the books that defined it, and all of them are free on Project Gutenberg.',
      'Open any one to read it in your browser, or add it to your library and have it narrated while you listen.',
    ],
    bookIds: [84, 345, 43, 768, 174, 209, 10007, 175],
  },
  {
    slug: 'short-classics',
    title: 'Short classics for a first audiobook',
    description:
      'Seven short classics you can finish in a few sittings, from The Yellow Wallpaper to A Christmas Carol, free to read and narrate.',
    intro: [
      'A short book is a good way to try narration: it finishes quickly, and the voice and speed are easy to judge. These seven are all short, and all free on Project Gutenberg.',
    ],
    bookIds: [1952, 844, 46, 35, 1064, 932, 209],
  },
]

export const findList = (slug: string) => LISTS.find((l) => l.slug === slug)
