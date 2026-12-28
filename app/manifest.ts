import type { MetadataRoute } from 'next'
import { BRAND } from '@/lib/brand'

/*
 * What lets a browser offer to install the app. Public on purpose - the
 * browser fetches it without credentials, and it holds nothing about anyone.
 *
 * Colours are DESIGN.md's paper ground. The manifest has no dark variant, so
 * the splash is paper whichever ground the reader chose; the pages themselves
 * follow the chosen ground once they paint.
 *
 * `start_url` is the shelf: an installed app opens on the library, and a
 * signed-out visitor is sent on to sign-in from there like anywhere else. No
 * service worker is registered - current Chrome and Edge install from the
 * manifest alone, and Safari adds to the Home Screen without one.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: BRAND.name,
    short_name: BRAND.shortName,
    description: BRAND.tagline,
    start_url: '/library',
    scope: '/',
    display: 'standalone',
    background_color: '#f4f1ea',
    theme_color: '#f4f1ea',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
