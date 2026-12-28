/**
 * Every catalog file under messages/<locale>/<namespace>.json.
 *
 * One file per area, so work on two areas never edits the same file. A new
 * area adds its name here and an `en` file; the other languages follow.
 */
export const NAMESPACES = [
  'common',
  'chrome',
  'metadata',
  'auth',
  'landing',
  'site',
  'legal',
  'pricing',
  'library',
  'store',
  'book',
  'reader',
  'synthesis',
  'player',
  'export',
  'storage',
  'account',
  'settings',
  'billing',
  'misc',
] as const
export type Namespace = (typeof NAMESPACES)[number]
