/**
 * What the product is called, everywhere a person can read it.
 *
 * Renaming the product is a change to this file and nothing else - the
 * wordmark is live text for the same reason, and the icon carries no
 * lettering.
 *
 * NOT for internal identifiers. The browser's audio database
 * ('audiobook-audio' in lib/audio/browser-store.ts), the `audiobook:*`
 * window events, storage keys and cache names are a compatibility contract
 * with what is already on people's devices: renaming the database would
 * open an empty one and every reader's generated audio would be gone.
 * `app/__tests__/brand.test.ts` holds that line.
 *
 * The common noun - "make an audiobook from your EPUB" - is not the brand
 * either, and stays ordinary copy.
 */
export const BRAND = {
  /** The name, as a reader sees it in titles, the wordmark and copy. */
  name: 'Elsewhere',
  /** Under an installed app's icon. Twelve characters at most. */
  shortName: 'Elsewhere',
  /** One line on what it does, for metadata and the install sheet. */
  tagline: 'Read the books you own in your browser, and listen along when you like.',
} as const

/**
 * The product's own accounts elsewhere on the web. Feeds the footer's
 * Follow column and the Organization schema's `sameAs`, which is how a
 * search engine ties those accounts to this site. Only accounts that exist
 * belong here: a `sameAs` pointing at a profile that is not ours is worse
 * than none. Product Hunt is not here yet.
 */
export const PROFILES: readonly { label: string; url: string }[] = [
  { label: 'X', url: 'https://x.com/elsewhereweb' },
  { label: 'LinkedIn', url: 'https://www.linkedin.com/in/listenelsewhere/' },
  { label: 'Instagram', url: 'https://www.instagram.com/listenelsewhere/' },
  { label: 'Reddit', url: 'https://www.reddit.com/user/listenelsewhere/' },
  { label: 'YouTube', url: 'https://www.youtube.com/@elsewhereweb' },
]
