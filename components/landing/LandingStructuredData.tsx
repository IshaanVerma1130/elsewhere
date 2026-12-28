import { FAQS } from './faq-content'
import { HERO_TITLE } from './hero/LandingHero'
import { BRAND } from '@/lib/brand'

// `<` is escaped so no string in the data can close the script element early.
const toJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c')

export function LandingStructuredData() {
  const softwareAppSchema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: BRAND.name,
    // The page's own h1, so a search engine is told what a visitor reads.
    headline: HERO_TITLE,
    description:
      'An online reader for the DRM-free books you own: EPUB, MOBI, AZW3, FB2, PDF and comics. An AI voice made on your own device reads along word by word, and a finished book exports as one M4B audiobook with chapters.',
    applicationCategory: 'MultimediaApplication',
    // Worded as the FAQ and the comparison word it.
    operatingSystem:
      'Any modern web browser. Narration is generated on the device’s processor, in any recent browser, Safari included; ten English voices use the graphics card and need WebGPU.',
    // The free plan and Member, as the pricing page and the FAQ word them.
    offers: [
      { '@type': 'Offer', name: 'Free', price: 0, priceCurrency: 'USD' },
      {
        '@type': 'Offer',
        name: 'Member',
        price: 6,
        priceCurrency: 'USD',
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: 6,
          priceCurrency: 'USD',
          billingDuration: 'P1M',
        },
      },
    ],
    featureList: [
      'Read along as it reads to you',
      'Make the page yours',
      'Highlight, take notes, export them',
      'Every format you own',
      'Footnotes, maths and tables, as printed',
      'Thousands of free classics',
      'Export one M4B audiobook with chapters',
      'Take it anywhere',
    ],
  }

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQS.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toJson(softwareAppSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toJson(faqSchema) }}
      />
    </>
  )
}
