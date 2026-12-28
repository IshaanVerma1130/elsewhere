import { Ambient } from './Ambient'
import { Header } from './Header'
import { Stage } from './Stage'
import { Chapters } from './Chapters'
import { HowItWorks } from './HowItWorks'
import { Shelves } from './Shelves'
import { Platforms } from './Platforms'
import { Compare } from '@/components/landing/compare/Compare'
import { Pricing } from './Pricing'
import type { LandingBilling } from './MemberCard'
import { Faq } from './Faq'
import { Closing } from './Closing'
import { Reveal } from './Reveal'
import './home.css'

/*
 * Opens on the Ink ground for anyone who has not chosen one on this page.
 * The layout's own script stored the device's ground on a first visit; this
 * overrides it for this page only, before anything below paints, and leaves
 * the stored choice alone so the app still opens on the reader's own ground.
 */
const INK_FIRST = `try{if(!localStorage.getItem('lp-toggled'))document.documentElement.dataset.theme='dark'}catch(e){}`

/**
 * The home page, in the app's own tokens: the reader's grounds, Literata,
 * cloth, foil, ribbon and Liquid Glass. LegalFooter/SiteFooter come from
 * app/layout.tsx and join this page's ground (home.css).
 */
export function LandingV5({ billingOn, billing }: { billingOn: boolean; billing?: LandingBilling }) {
  return (
    <div id="home" className="home">
      <script dangerouslySetInnerHTML={{ __html: INK_FIRST }} />
      <Reveal rootId="home" />
      <Ambient />
      <Header />
      <main>
        <Stage>
          <Chapters />
        </Stage>
        <HowItWorks />
        <Shelves />
        <Platforms />
        <Compare />
        <Pricing configured={billingOn} billing={billing} />
        <Faq />
        <Closing />
      </main>
    </div>
  )
}
