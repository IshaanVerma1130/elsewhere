import { NextResponse, type NextRequest } from 'next/server'
import { LOCALE_HEADER, splitLocalePath } from '@/i18n/paths'

/**
 * `/fr/pricing` is the plain /pricing page in French.
 *
 * The URL is rewritten to the plain path (so there is one route per page,
 * not five) and the language travels in a request header that
 * i18n/request.ts reads before the cookie and Accept-Language: the URL wins,
 * which is the point of giving a language its own address. A prefixed path
 * that has no twin (`/fr/library`) is not rewritten and answers 404.
 *
 * The header is deleted from every other request. A client could otherwise
 * send `x-locale: fr` to `/` and have the French page cached at the English
 * URL by anything in front of us.
 */
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers)
  headers.delete(LOCALE_HEADER)
  const hit = splitLocalePath(request.nextUrl.pathname)
  if (!hit) return NextResponse.next({ request: { headers } })
  headers.set(LOCALE_HEADER, hit.locale)
  const url = request.nextUrl.clone()
  url.pathname = hit.rest
  return NextResponse.rewrite(url, { request: { headers } })
}

// Pages only: not Next's own files, the API, or anything with a file extension.
export const config = { matcher: ['/((?!_next/|api/|.*\\.[a-zA-Z0-9]+$).*)'] }
