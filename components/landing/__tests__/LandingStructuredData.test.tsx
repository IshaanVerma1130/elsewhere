import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { LandingStructuredData } from '../LandingStructuredData'
import { FAQS } from '../faq-content'
import { BRAND } from '@/lib/brand'

describe('LandingStructuredData', () => {
  it('renders SoftwareApplication and FAQPage JSON-LD schemas', () => {
    const { container } = render(<LandingStructuredData />)
    const scripts = container.querySelectorAll('script[type="application/ld+json"]')
    expect(scripts.length).toBe(2)

    const appSchema = JSON.parse(scripts[0].textContent ?? '{}')
    expect(appSchema['@type']).toBe('SoftwareApplication')
    expect(appSchema.name).toBe(BRAND.name)
    expect(appSchema.applicationCategory).toBe('MultimediaApplication')

    const faqSchema = JSON.parse(scripts[1].textContent ?? '{}')
    expect(faqSchema['@type']).toBe('FAQPage')
    expect(faqSchema.mainEntity.length).toBeGreaterThan(3)
    // What a search engine is told must be exactly the questions on the page.
    expect(faqSchema.mainEntity.map((e: { name: string }) => e.name)).toEqual(FAQS.map((f) => f.q))
  })
})
