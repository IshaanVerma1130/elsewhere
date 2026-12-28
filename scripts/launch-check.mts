/**
 * Refuses to pass while the service is not fit to be public.
 *
 * Not a unit test: these are facts about a DEPLOYMENT, not about the
 * code, and they are meant to fail for as long as the answer is no.
 * Run it against the environment you are about to deploy:
 *
 *     npm run launch:check
 */
import { readFileSync, existsSync } from 'node:fs'
import { selectTtsKind } from '../lib/adapters/index'
import { legalFrom, unfilledLegal } from '../lib/legal'

// Read .env the way the running app does. Without this the check reports
// on the shell's environment, which is almost never the deployment's -
// and a launch gate that passes for the wrong reason is worse than none.
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  }
}

const problems: string[] = []
const notes: string[] = []

// 1. Legal pages naming nobody are worse than no legal pages: a DMCA
//    agent who cannot be reached forfeits the safe harbour the page
//    exists to claim.
//    legalFrom, not LEGAL: that one was read before the .env above was.
const unfilled = unfilledLegal(legalFrom(process.env))
if (unfilled.length > 0) {
  problems.push(
    `the legal pages still have placeholders: ${unfilled.join(', ')}. ` +
      'Set LEGAL_OPERATOR, LEGAL_ADDRESS and LEGAL_DMCA_REGISTRATION.',
  )
}

// 2. Sign-up fails closed: only ALLOW_PUBLIC_SIGNUP=true lets a stranger in.
const open = (process.env.ALLOW_PUBLIC_SIGNUP ?? '').trim().toLowerCase() === 'true'
if (!open) {
  problems.push('ALLOW_PUBLIC_SIGNUP is not "true". Nobody can sign in.')
}

// 3. Caps inherited by accident are still the caps strangers get.
for (const name of ['LIMIT_BOOKS', 'LIMIT_NARRATION_MS_PER_MONTH']) {
  if (!process.env[name]) notes.push(`${name} unset — running the built-in default`)
}

// 4. The privacy policy promises narration is produced on the user's own
//    machine and that the model download is the only thing that leaves it.
//    That is true for kokoro and mock, but selectTtsKind defaults to
//    "gemini" when TTS_PROVIDER is unset, and gemini synthesizes on the
//    SERVER by sending the book's text to Google. The policy would then be
//    true only by accident of this deployment's .env - and false the moment
//    someone unsets TTS_PROVIDER or copies this config without it.
const privacy = readFileSync('app/privacy/page.tsx', 'utf8')
if (/produced on your machine/.test(privacy)) {
  let tts: string
  try {
    tts = selectTtsKind(process.env)
  } catch {
    tts = process.env.TTS_PROVIDER ?? '(unset)'
  }
  if (tts !== 'kokoro' && tts !== 'mock') {
    const shown = process.env.TTS_PROVIDER ?? '(unset, which defaults to "gemini")'
    problems.push(
      `app/privacy/page.tsx promises the narration model runs on the user's machine, but ` +
        `TTS_PROVIDER is ${shown}: the gemini provider sends your book's text to Google to ` +
        'synthesize speech on the server, which the policy explicitly says does not happen. ' +
        'Set TTS_PROVIDER=kokoro (or "mock" for testing), or rewrite the paragraph to describe ' +
        'what the configured provider actually does.',
    )
  }
}

// 5. metadataBase/robots.ts/sitemap.ts fall back to http://localhost:3000
//    when AUTH_URL is unset - correct for local dev and CI, where nothing
//    reads the result but the build itself. In production that fallback is
//    silent: a deploy that forgets AUTH_URL serves a sitemap and Open Graph
//    tags advertising localhost to real crawlers and social scrapers,
//    defeating the entire point of publishing them.
const authUrl = (process.env.AUTH_URL ?? '').trim()
if (authUrl === '') {
  problems.push(
    'AUTH_URL is not set. sitemap.xml, robots.txt and the Open Graph image would all fall back to ' +
      'http://localhost:3000 and publish that origin to real crawlers and social scrapers. Set ' +
      'AUTH_URL to the public origin this deploys behind.',
  )
} else {
  let parsed: URL | null = null
  try {
    parsed = new URL(authUrl)
  } catch {
    problems.push(`AUTH_URL is "${authUrl}", which is not a valid URL. Set it to the public origin.`)
  }
  const hostname = parsed?.hostname ?? ''
  // A scheme-less value parses, but not as a host: new URL('localhost:3000')
  // gives protocol 'localhost:' and an EMPTY hostname, so the three
  // comparisons below all miss and the one value this gate exists to
  // refuse walks straight through it.
  if (parsed && hostname === '') {
    problems.push(
      `AUTH_URL is "${authUrl}", which has no scheme: it parses as the "${parsed.protocol}" ` +
        'protocol with no host at all, so nothing can tell whether it is public. Write it in ' +
        'full, as https://your-domain.',
    )
  } else if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    problems.push(
      `AUTH_URL is "${authUrl}". sitemap.xml, robots.txt and the Open Graph image would publish ` +
        'that localhost origin to real crawlers and social scrapers instead of your public domain. ' +
        'Set AUTH_URL to the public origin this deploys behind.',
    )
  }
}

for (const n of notes) console.log(`note: ${n}`)
if (problems.length > 0) {
  console.error('\nNot ready to be public:')
  for (const p of problems) console.error(`  ✗ ${p}`)
  process.exit(1)
}
console.log(
  '\nready: legal pages complete, sign-up open, privacy claims match the configured provider, AUTH_URL is public',
)
