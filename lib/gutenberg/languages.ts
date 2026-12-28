/**
 * The languages the dialog offers, English first and the default. Gutendex
 * takes any two-letter code; these are the ones with enough books to be worth
 * a menu entry. '' means every language.
 */
export const GUTENBERG_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'es', label: 'Spanish' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'fi', label: 'Finnish' },
  { code: 'la', label: 'Latin' },
  { code: '', label: 'Any language' },
] as const
