import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { legalFrom, unfilledLegal } from '@/lib/legal'
import { CREDITED_BY_HAND, PIPER_VOICES } from '@/lib/adapters/tts/piper-voices'

const ROOT = path.resolve(__dirname, '../..')
const PAGES = ['app/terms/page.tsx', 'app/privacy/page.tsx', 'app/refunds/page.tsx', 'app/dmca/page.tsx']

describe('the pages that have to exist before this is public', () => {
  it('reaches every legal page from every page', () => {
    // Google's OAuth policy requires the privacy policy to be reachable
    // without signing in, and a page that can forget to carry these links
    // eventually does - so they live in the root layout.
    const layout = fs.readFileSync(path.join(ROOT, 'app/layout.tsx'), 'utf8')
    expect(layout).toContain('LegalFooter')
    const footer = fs.readFileSync(path.join(ROOT, 'components/legal/LegalFooter.tsx'), 'utf8')
    // Signed out, the layout renders SiteFooter instead, whose links come
    // from lib/site/links.ts - so the table has to carry them all too.
    const siteLinks = fs.readFileSync(path.join(ROOT, 'lib/site/links.ts'), 'utf8')
    for (const href of ['/terms', '/privacy', '/refunds', '/dmca']) {
      expect(footer, href).toContain(`href="${href}"`)
      expect(siteLinks, href).toContain(`href: '${href}'`)
    }
  })

  it('refuses to launch while the operator has not said who they are', () => {
    // The check used to grep lib/legal.ts for '[LIKE THIS]' in single quotes
    // while the file used double ones, so it could never fail. A deployment
    // that forgets these would publish a DMCA page naming nobody.
    expect(unfilledLegal(legalFrom({}))).toEqual([
      '[OPERATOR NAME]',
      '[JURISDICTION]',
      '[POSTAL ADDRESS]',
      '[DMCA REGISTRATION]',
      '[HOSTING ARRANGEMENT]',
    ])
    const filled = legalFrom({
      LEGAL_OPERATOR: 'Example Ltd',
      LEGAL_ADDRESS: '1 Example Street | London',
      LEGAL_DMCA_REGISTRATION: 'DMCA-0000000',
      LEGAL_JURISDICTION: 'England and Wales',
      LEGAL_HOSTING: 'The service runs on a rented server.',
    })
    expect(unfilledLegal(filled)).toEqual([])
    expect(filled.address).toEqual(['1 Example Street', 'London'])
  })

  it('states what the server actually stores', () => {
    // The strategy document says "the text never leaves the machine".
    // The schema stores chunks.rawText server-side, so the privacy policy
    // must say so plainly rather than repeat the slogan.
    const privacy = fs.readFileSync(path.join(ROOT, 'app/privacy/page.tsx'), 'utf8')
    expect(privacy).toMatch(/text of your books is uploaded to and stored on our server/i)
  })

  it('discloses the model download', () => {
    // The client fetches the voice model from Hugging Face's CDN,
    // which tells them a device is downloading it. The policy's whole
    // value is that it describes what the code does.
    const privacy = fs.readFileSync(path.join(ROOT, 'app/privacy/page.tsx'), 'utf8')
    expect(privacy).toMatch(/Hugging Face/)
  })

  it('discloses the error monitor', () => {
    // Sentry receives, from browser and server, URLs that carry book
    // ids, the opaque user id, breadcrumbs, and the reader's IP at the
    // transport level whatever sendDefaultPii says. A processor the
    // policy does not name is a processor the reader cannot refuse.
    const privacy = fs.readFileSync(path.join(ROOT, 'app/privacy/page.tsx'), 'utf8')
    expect(privacy).toMatch(/Sentry/)
  })

  it('carries every element a DMCA notice needs', () => {
    const dmca = fs.readFileSync(path.join(ROOT, 'app/dmca/page.tsx'), 'utf8')
    for (const required of ['512(c)(3)', '512(g)', 'penalty of perjury', '512(f)']) {
      expect(dmca, required).toContain(required)
    }
  })

  // CC BY, and Dioco's licence, make credit a condition of use. A voice
  // added to the catalogue under one of them with no line on the Terms page
  // would be a breach nobody noticed: the three credited by hand must be
  // named in the page, every other voice that owes credit must carry the
  // `credit` the page lists it from.
  it('credits every voice whose licence asks for it', () => {
    const terms = fs.readFileSync(path.join(ROOT, 'app/terms/page.tsx'), 'utf8')
    const owes = PIPER_VOICES.filter((v) => /^(CC BY|custom|Apache)/.test(v.licence))
    expect(owes.length).toBeGreaterThan(0)
    for (const v of owes) {
      if (CREDITED_BY_HAND.includes(v.id)) expect(terms, v.name).toContain(v.name)
      else expect(v.credit, v.id).toBeDefined()
    }
  })

  it('keeps every legal page public', () => {
    const allow = fs.readFileSync(path.join(ROOT, 'app/__tests__/auth-coverage.test.ts'), 'utf8')
    for (const page of PAGES) expect(allow, page).toContain(page)
  })
})
