/**
 * The catalogue's genres: Project Gutenberg's "Category: …" bookshelves,
 * which Gutendex matches with `topic` (a case-insensitive substring of a
 * bookshelf or subject). Ordered by size (local catalogue, 2026-10-14).
 * The Store shows the first eight and folds the rest.
 */
export type Genre = { slug: string; label: string; topic: string }

const g = (slug: string, label: string, category: string): Genre => ({ slug, label, topic: `Category: ${category}` })

export const GENRES: readonly Genre[] = [
  g('novels', 'Novels', 'Novels'),
  g('adventure', 'Adventure', 'Adventure'),
  g('children', 'Children & young adult', 'Children & Young Adult Reading'),
  g('crime-mystery', 'Crime & mystery', 'Crime, Thrillers and Mystery'),
  g('sci-fi-fantasy', 'Science fiction & fantasy', 'Science-Fiction & Fantasy'),
  g('romance', 'Romance', 'Romance'),
  g('poetry', 'Poetry', 'Poetry'),
  g('philosophy', 'Philosophy & ethics', 'Philosophy & Ethics'),
  g('historical-novels', 'Historical novels', 'Historical Novels'),
  g('short-stories', 'Short stories', 'Short Stories'),
  g('humour', 'Humour', 'Humour'),
  g('classics', 'Classics of literature', 'Classics of Literature'),
  g('biographies', 'Biographies', 'Biographies'),
  g('plays', 'Plays & drama', 'Plays/Films/Dramas'),
  g('mythology', 'Mythology & folklore', 'Mythology, Legends & Folklore'),
  g('essays', 'Essays, letters & speeches', 'Essays, Letters & Speeches'),
  g('religion', 'Religion & spirituality', 'Religion/Spirituality'),
  g('travel', 'Travel writing', 'Travel Writing'),
  g('british-literature', 'British literature', 'British Literature'),
  g('american-literature', 'American literature', 'American Literature'),
  g('french-literature', 'French literature', 'French Literature'),
  g('german-literature', 'German literature', 'German Literature'),
  g('russian-literature', 'Russian literature', 'Russian Literature'),
  g('history-modern', 'Modern history', 'History - Modern (1750+)'),
  g('history-american', 'American history', 'History - American'),
  g('history-european', 'European history', 'History - European'),
  g('history-british', 'British history', 'History - British'),
  g('history-ancient', 'Ancient history', 'History - Ancient'),
  g('history-medieval', 'Medieval history', 'History - Medieval/Middle Ages'),
  g('history-warfare', 'Military history', 'History - Warfare'),
  g('nature', 'Nature, gardening & animals', 'Nature/Gardening/Animals'),
  g('art', 'Art', 'Art'),
  g('music', 'Music', 'Music'),
  g('architecture', 'Architecture', 'Architecture'),
  g('science-biology', 'Biology', 'Science - Biology'),
  g('science-physics', 'Physics', 'Science - Physics'),
  g('engineering', 'Engineering & technology', 'Engineering & Technology'),
  g('health', 'Health & medicine', 'Health & Medicine'),
  g('psychology', 'Psychology', 'Psychiatry/Psychology'),
  g('politics', 'Politics', 'Politics'),
  g('law', 'Law & criminology', 'Law & Criminology'),
  g('sociology', 'Sociology', 'Sociology'),
  g('education', 'Teaching & education', 'Teaching & Education'),
  g('archaeology', 'Archaeology & anthropology', 'Archaeology & Anthropology'),
  g('how-to', 'How-to', 'How To ...'),
  g('cooking', 'Cooking & drinking', 'Cooking & Drinking'),
  g('sports', 'Sports & hobbies', 'Sports/Hobbies'),
  g('journals', 'Journals & diaries', 'Journals'),
  g('reference', 'Reference', 'Encyclopedias/Dictionaries/Reference'),
  g('mathematics', 'Mathematics', 'Mathematics'),
  g('chemistry', 'Chemistry', 'Science - Chemistry/Biochemistry'),
  g('economics', 'Economics', 'Economics'),
  g('business', 'Business & management', 'Business/Management'),
  g('history-early-modern', 'Early modern history', 'History - Early Modern (c. 1450-1750)'),
  g('history-royalty', 'Royalty', 'History - Royalty'),
  g('journalism', 'Journalism, media & writing', 'Journalism/Media/Writing'),
  g('language', 'Language & communication', 'Language & Communication'),
  g('fashion', 'Fashion', 'Fashion'),
  g('nutrition', 'Nutrition', 'Nutrition'),
  g('old-age', 'Old age', 'Old Age & the Elderly'),
  g('environment', 'Environmental issues', 'Environmental Issues'),
]

const BY_SLUG = new Map(GENRES.map((genre) => [genre.slug, genre]))
const BY_TOPIC = new Map(GENRES.map((genre) => [genre.topic, genre]))

export function genreBySlug(slug: string): Genre | undefined {
  return BY_SLUG.get(slug)
}

/** The genres a book's bookshelves name, in the list's order. */
export function genresFromBookshelves(shelves: string[]): Genre[] {
  const found = new Set(shelves.map((s) => BY_TOPIC.get(s)).filter((x): x is Genre => x !== undefined))
  return GENRES.filter((genre) => found.has(genre))
}
