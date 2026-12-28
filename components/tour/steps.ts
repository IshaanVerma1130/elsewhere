import type { TourName } from '@/lib/tour/db'

/** One stop on a tour: the element it points at (`data-tour`), and the key of what it says in the `misc` catalog under `tour.<tour>.<key>`. */
export type TourStep = { anchor: string; key: string }

/**
 * Short tours, each where the thing it explains is: a reader with no book
 * yet cannot be shown a book. Themes and the Studio are toured the first
 * time their sheet opens; a step whose control is not showing (the Studio
 * shows different controls while it is making audio) is left out.
 */
export const TOURS: Record<TourName, TourStep[]> = {
  library: [
    {
      anchor: 'add-book',
      key: 'addBook',
    },
    {
      anchor: 'free-books',
      key: 'freeBooks',
    },
    {
      anchor: 'account',
      key: 'account',
    },
  ],
  reader: [
    {
      anchor: 'reading',
      key: 'reading',
    },
    {
      anchor: 'menu',
      key: 'menu',
    },
    {
      anchor: 'player',
      key: 'player',
    },
  ],
  themes: [
    {
      anchor: 'themes-tiles',
      key: 'themesTiles',
    },
    {
      anchor: 'themes-size',
      key: 'themesSize',
    },
    {
      anchor: 'themes-customise',
      key: 'themesCustomise',
    },
  ],
  studio: [
    {
      anchor: 'studio-voice',
      key: 'studioVoice',
    },
    {
      anchor: 'studio-storage',
      key: 'studioStorage',
    },
    {
      anchor: 'studio-start',
      key: 'studioStart',
    },
    {
      anchor: 'studio-progress',
      key: 'studioProgress',
    },
    {
      anchor: 'studio-stop',
      key: 'studioStop',
    },
    {
      anchor: 'studio-more',
      key: 'studioMore',
    },
  ],
}
