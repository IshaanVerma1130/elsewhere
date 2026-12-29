/**
 * The house binding: the cloth the product's own marks are bound in (the
 * wordmark's ribbon). Bottle green on the light grounds and charcoal on the
 * dark ones, in the same two-tone form as a book's cloth, so `.cloth` picks
 * the tone from the ground. It was oxblood until 2026-11-04, when the owner
 * found the red out of keeping with the rest of the app.
 */
export const HOUSE_CLOTH: Record<string, string> = {
  '--cloth-deep': '#24493a',
  '--cloth-bright': '#c4bfb6',
}

/** A large board of the house binding (a field, not a mark): green on light grounds, a dark charcoal on dark ones. */
export const HOUSE_BOARD = 'light-dark(#24493a, #34312e)'
