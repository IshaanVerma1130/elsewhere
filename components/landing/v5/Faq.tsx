import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { FAQ_GUIDE_HREF, FAQ_IDS } from '@/components/landing/faq-content'

/** The same questions the FAQPage structured data lists, as a quiet accordion. */
export function Faq() {
  const t = useTranslations('landing')
  return (
    <section id="faq" className="sec" aria-labelledby="faq-h">
      <div className="wrap faq">
        <div className="sec-head faq-head" data-rise>
          <h2 id="faq-h">{t('v5.faq.title')}</h2>
          <p>{t('v5.faq.lead')}</p>
        </div>
        <div data-rise>
          {FAQ_IDS.map((id) => (
            <details key={id} className="faq-item">
              <summary>{t(`faq.items.${id}.q`)}<span aria-hidden="true" /></summary>
              <div className="faq-a"><p>{t.rich(`faq.items.${id}.a`, { guide: (c) => <Link href={FAQ_GUIDE_HREF}>{c}</Link> })}</p></div>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
