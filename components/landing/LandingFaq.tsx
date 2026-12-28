'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { FAQ_GUIDE_HREF, FAQ_IDS } from './faq-content'

/*
 * Accordion per the WAI-ARIA pattern: each question is a button inside an h3,
 * with aria-expanded and aria-controls pointing at an answer region. The copy
 * comes from faq-content.ts, the same array the FAQPage JSON-LD is built from.
 */
export function LandingFaq() {
  const t = useTranslations('landing')
  const [openIdx, setOpenIdx] = useState<number | null>(0)
  const baseId = useId()

  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="scroll-mt-20 border-t border-rule bg-ground-sunk py-20"
    >
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <div className="text-center">
          <p className="font-band text-xs font-bold uppercase tracking-[0.2em] text-ink-faint">
            {t('faq.eyebrow')}
          </p>
          <h2
            id="faq-title"
            className="mt-2 font-band text-3xl font-semibold tracking-tight text-ink sm:text-4xl"
          >
            {t('faq.title')}
          </h2>
        </div>

        <div className="mt-12 divide-y divide-rule rounded-sm border border-rule bg-ground">
          {FAQ_IDS.map((id, idx) => {
            const isOpen = openIdx === idx
            const buttonId = `${baseId}-q${idx}`
            const panelId = `${baseId}-a${idx}`
            return (
              <div key={id}>
                <h3>
                  <button
                    type="button"
                    id={buttonId}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenIdx(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 p-4 text-left font-band text-base font-semibold text-ink hover:text-reading focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)] sm:p-5"
                  >
                    <span>{t(`faq.items.${id}.q`)}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className={`h-4 w-4 shrink-0 motion-safe:transition-transform motion-safe:duration-200 ${
                        isOpen ? 'rotate-180 text-reading' : 'text-ink-faint'
                      }`}
                    />
                  </button>
                </h3>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={buttonId}
                  hidden={!isOpen}
                  className="px-4 pb-4 sm:px-5 sm:pb-5"
                >
                  <p className="text-[17px] leading-relaxed text-ink-soft">{t.rich(`faq.items.${id}.a`, { guide: (c) => <Link href={FAQ_GUIDE_HREF}>{c}</Link> })}</p>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
