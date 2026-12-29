import createNextIntlPlugin from 'next-intl/plugin'
import type { NextConfig } from 'next'

// Enforced: the directives that cannot break a page here. frame-ancestors is
// the modern X-Frame-Options (and wins over it where both are sent);
// object-src and base-uri close the two injection routes that need no script.
const CSP_ENFORCED = "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"

// Report-only: the full policy, written from what the app actually loads, so
// violations show in the browser console without anything being blocked.
// 'unsafe-inline' stays on script-src because Next's bootstrap and the
// theme-init script are inline and there is no nonce yet. 'wasm-unsafe-eval'
// is onnxruntime-web; blob: workers are the MP3 encoder and its threads.
// Piper voices come from
// huggingface.co and redirect to its CDN hosts.
// Once a week of real use shows no violations, move this to the enforced
// header (Content-Security-Policy) and drop the Report-Only name.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: https://huggingface.co https://*.hf.co",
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

  // Kept out of the bundle so scripts/reset-password.mjs can import it from
  // the standalone server's node_modules.
  serverExternalPackages: ['postgres'],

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
    ]
  },
}

const withNextIntl = createNextIntlPlugin('./i18n/request.ts')

export default withNextIntl(nextConfig)
