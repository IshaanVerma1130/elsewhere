/**
 * The Store's reading lists: Project Gutenberg's curated bookshelf
 * collections (gutenberg.org/ebooks/bookshelf), each a group of shelves.
 *
 * A shelf is matched in the catalogue the way a subject is: Gutendex's
 * `topic` is a case-insensitive substring of a bookshelf name, so "Opera"
 * also finds a shelf whose name merely contains it. Opens as a Store search
 * (`/store?subject=<shelf>`), with the Store's own count of what it lists.
 *
 * A snapshot of Gutenberg's list, 2026-11-13, kept to the shelves that hold
 * at least five English books here and dropped where another language's
 * shelf only repeated one (Gutenberg's "FR …", "IT …"). "Category: …"
 * shelves are the Store's genres, not repeated. Gutenberg's own "Emmy's
 * Picks" is a volunteer's list of books, not a topic, so it is not here.
 */
export interface ShelfCollection {
  slug: string
  title: string
  blurb: string
  shelves: string[]
}

export const SHELF_COLLECTIONS: ShelfCollection[] = [
  {
    slug: 'animals',
    title: 'Animals',
    blurb: "Wild birds, mammals and insects, pets and farm animals, in natural histories and stories.",
    shelves: ["Animal", "Animals-Domestic", "Animals-Wild", "Animals-Wild-Birds", "Animals-Wild-Insects", "Animals-Wild-Mammals", "Animals-Wild-Reptiles and Amphibians", "Animals-Wild-Trapping"],
  },
  {
    slug: 'children',
    title: 'For children',
    blurb: "Picture books, fairy tales, verse, school stories and series for young readers.",
    shelves: ["Child's Own Book of Great Musicians", "Children's Anthologies", "Children's Biography", "Children's Book Series", "Children's Fiction", "Children's History", "Children's Instructional Books", "Children's Literature", "Children's Myths, Fairy Tales, etc.", "Children's Picture Books", "Children's Religion", "Children's Verse", "Christmas", "School Stories"],
  },
  {
    slug: 'countries',
    title: 'Countries',
    blurb: "Books about and from a place: travel journals and histories, country by country.",
    shelves: ["Africa", "Argentina", "Australia", "Bulgaria", "Canada", "Czech", "Egypt", "France", "Germany", "Greece", "India", "Italy", "New Zealand", "Norway", "South Africa", "South America", "Travel", "United Kingdom", "United States", "Women's Travel Journals"],
  },
  {
    slug: 'crime',
    title: 'Crime',
    blurb: "Detective fiction, mystery, and true crime.",
    shelves: ["Crime Fiction", "Crime Nonfiction", "Detective Fiction", "Mystery Fiction"],
  },
  {
    slug: 'education',
    title: 'Education',
    blurb: "Teaching, learning and language education.",
    shelves: ["Education", "Language Education"],
  },
  {
    slug: 'fiction',
    title: 'Fiction',
    blurb: "Science fiction, fantasy, horror, westerns, humour and historical fiction.",
    shelves: ["Adventure", "Children's Fiction", "Crime Fiction", "Detective Fiction", "Erotic Fiction", "Fantasy", "Gothic Fiction", "Historical Fiction", "Horror", "Humor", "Mystery Fiction", "Precursors of Science Fiction", "Romantic Fiction", "Science Fiction", "Science Fiction by Women", "Western"],
  },
  {
    slug: 'law',
    title: 'Law',
    blurb: "Legal codes, famous trials and legal history.",
    shelves: ["British Law", "Canon Law", "United States Law"],
  },
  {
    slug: 'music',
    title: 'Music',
    blurb: "Opera, music history and writing about composers.",
    shelves: ["Child's Own Book of Great Musicians", "Music", "Opera"],
  },
  {
    slug: 'religion',
    title: 'Religion',
    blurb: "The world's faiths and mythologies, from Buddhism to Christianity.",
    shelves: ["Atheism", "Bahá'í Faith", "Buddhism", "Christianity", "Hinduism", "Islam", "Judaism", "Latter Day Saints", "Mythology", "Paganism", "The Christian Foundation"],
  },
  {
    slug: 'science',
    title: 'Science',
    blurb: "Astronomy, biology, chemistry, physics, natural history and more.",
    shelves: ["Astronomy", "Biology", "Botany", "Chemistry", "Ecology", "Geology", "Mathematics", "Microbiology", "Microscopy", "Natural History", "Physics", "Physiology", "Precursors of Science Fiction", "Science Fiction", "Science Fiction by Women", "Scientific American", "Women in Science, Technology, Engineering, and Mathematics", "Zoology"],
  },
  {
    slug: 'social-sciences',
    title: 'Social sciences',
    blurb: "Sociology, slavery, suffrage, racism, anarchism and transport.",
    shelves: ["Anarchism", "Crime Nonfiction", "Racism", "Slavery", "Sociology", "Suffrage", "Transportation"],
  },
  {
    slug: 'technology',
    title: 'Technology',
    blurb: "Engineering, manufacturing, crafts, woodwork and cookbooks.",
    shelves: ["Cookbooks and Cooking", "Crafts", "Engineering", "Manufacturing", "Technology", "Women in Science, Technology, Engineering, and Mathematics", "Woodwork"],
  },
  {
    slug: 'wars',
    title: 'Wars',
    blurb: "The Civil War, both World Wars and other conflicts, from those who lived them.",
    shelves: ["American Revolutionary War", "Boer War", "Spanish American War", "US Civil War", "World War I", "World War II"],
  },
]

export const findCollection = (slug: string) => SHELF_COLLECTIONS.find((c) => c.slug === slug)
