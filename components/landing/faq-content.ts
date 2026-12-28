import en from '@/messages/en/landing.json'

/*
 * The one source for the landing page's questions. The on-page accordion and
 * the FAQPage JSON-LD both read it, so what a search engine is told is exactly
 * what a visitor can read on the page. Every answer is checked against the
 * code; answers stay plain strings, because the JSON-LD reads them as text.
 *
 * The words live in messages/en/landing.json under `faq.items`; the accordion
 * renders them in the reader's language by id. This array is their English
 * form, for the structured data and /llms-full.txt, which stay English.
 */
export const FAQ_IDS = Object.keys(en.faq.items)

// An answer may wrap words in <guide>…</guide> to link them to the guide on
// where DRM-free books come from. The structured data and llms-full.txt read
// the same sentence as text, so the tags come off here.
export const FAQS: { q: string; a: string }[] = Object.values(en.faq.items).map(({ q, a }) => ({
  q,
  a: a.replace(/<\/?guide>/g, ''),
}))

/** Where the <guide> tag in an FAQ answer points. English only, like every guide. */
export const FAQ_GUIDE_HREF = '/guides/where-to-find-drm-free-ebooks'
