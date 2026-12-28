import createNextIntlPlugin from 'next-intl/plugin'
import type { NextConfig } from 'next'

// Enforced: the directives that cannot break a page here. frame-ancestors is
// the modern X-Frame-Options (and wins over it where both are sent);
// object-src and base-uri close the two injection routes that need no script.
// form-action is left out on purpose: Chrome applies it to the redirect that
// follows a form post, and sign-in posts and is then sent to Google.
const CSP_ENFORCED = "frame-ancestors 'self'; object-src 'none'; base-uri 'self'"

// Report-only: the full policy, written from what the app actually loads, so
// violations show in the browser console without anything being blocked.
// 'unsafe-inline' stays on script-src because Next's bootstrap and the
// theme-init script are inline and there is no nonce yet. 'wasm-unsafe-eval'
// is onnxruntime-web; blob: workers are the MP3 encoder and its threads.
// Cloudflare injects its analytics beacon (static.cloudflareinsights.com,
// which reports to cloudflareinsights.com) at the edge, so no source file
// mentions it; the live page showed it.
// Paddle.js, which the home page loads for Retain, pulls paddle.css from
// cdn.paddle.com and profitwell.js from public.profitwell.com; Chrome's Issues
// panel reported both (PageSpeed, 2026-11-06). Piper voices come from
// huggingface.co and redirect to its CDN hosts.
// Once a week of real use shows no violations, move this to the enforced
// header (Content-Security-Policy) and drop the Report-Only name.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com https://cdn.paddle.com https://public.profitwell.com https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://cdn.paddle.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: https://huggingface.co https://*.hf.co https://challenges.cloudflare.com https://*.paddle.com https://*.ingest.sentry.io https://cloudflareinsights.com",
  "frame-src https://challenges.cloudflare.com https://*.paddle.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ')

// A book's pictures are served from our origin, and an SVG is a document
// that can run script when its address is opened. `sandbox` with no
// allowances stops that; the style and data: sources keep the drawing as the
// book drew it. Set here, not on the route: Next sends a header this file
// has set and drops a route handler's header of the same name.
const CSP_BOOK_IMAGE =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'; base-uri 'none'; sandbox"

const nextConfig: NextConfig = {
  // Next announces itself in X-Powered-By on every response; nothing reads it.
  poweredByHeader: false,

  // `next dev` and `next build` write incompatible artifacts into the same
  // .next directory, so running a build while a dev server is up corrupts it
  // (missing vendor chunks, "Cannot find module './611.js'", _document errors).
  // The verification build sets NEXT_DIST_DIR so it lands somewhere else and
  // can never clobber a running dev server.
  distDir: process.env.NEXT_DIST_DIR || '.next',

  // Emits .next/standalone with a minimal server and only the
  // dependencies actually reached, which is what the container copies.
  output: 'standalone',

  // Cross-origin isolation, so the processor path can generate on several
  // cores. onnxruntime-web runs its WASM single-threaded unless the page
  // has SharedArrayBuffer, which browsers only grant to an isolated page:
  // without these, an 8-core laptop narrated at 0.6x real time on one core.
  // With them, onnxruntime picks min(4, cores / 2) threads by itself.
  //
  // require-corp rather than credentialless: Safari supports only the
  // former. It is safe here because nothing on any page is loaded from
  // another origin except the model, which is fetched with CORS, and CORS
  // satisfies require-corp. Anything cross-origin added later (an <img>
  // from an avatar host, an embed) must send CORP or CORS, or it will not
  // load. Applied to every path, public files included: the worker scripts
  // and onnxruntime's own thread workers must carry it too.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
          // Caddy sends these too (deploy/vps/Caddyfile); sending them from
          // the app means the Pi and a bare container carry them as well.
          { key: 'Content-Security-Policy', value: CSP_ENFORCED },
          { key: 'Content-Security-Policy-Report-Only', value: CSP_REPORT_ONLY },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      // Listed after the rule above, because the later rule wins.
      {
        source: '/api/images/:path*',
        headers: [{ key: 'Content-Security-Policy', value: CSP_BOOK_IMAGE }],
      },
      // The sign-in page is the one page that embeds another origin: the
      // Turnstile widget is an iframe from challenges.cloudflare.com, which
      // require-corp would block. It generates nothing, so it does not need
      // isolation. Listed after the rule above, because when two rules set
      // the same header the later one wins.
      {
        source: '/signin',
        headers: [{ key: 'Cross-Origin-Embedder-Policy', value: 'unsafe-none' }],
      },
      // Checkout is the other one. Paddle.js loads from cdn.paddle.com and
      // opens its overlay in an iframe, and neither sends CORP, so under
      // require-corp the script comes back blocked and the prices and the
      // button silently fall back. The popup variant of COOP keeps PayPal's
      // window able to talk back. Neither page generates audio.
      // The home page loads Paddle.js too, for Retain (failed-payment recovery),
      // which asks for it on a brand page. It generates nothing. Its links into the
      // app are full page loads (components/landing/PaddleRetain.tsx), so the
      // reader never inherits this page's looser headers.
      {
        source: '/:locale(fr|de|es|zh)?/:page(pricing|welcome)?',
        headers: [
          { key: 'Cross-Origin-Embedder-Policy', value: 'unsafe-none' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
        ],
      },
    ]
  },
}

const withNextIntl = createNextIntlPlugin('./i18n/request.ts')

export default withNextIntl(nextConfig)
