import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { localizedPath } from '@/i18n/paths'
import { Ribbon } from '@/components/binding/Ribbon'
import { Voices } from './Voices'

const COVERS = [
  { id: '1342', alt: 'Pride and Prejudice' },
  { id: '215', alt: 'The Call of the Wild' },
  { id: '103', alt: 'Around the World in Eighty Days' },
  { id: '1727', alt: 'The Odyssey' },
  { id: '831', alt: null },
]

const INDEX = ['formats', 'freeBooks', 'place', 'views'] as const

const LIMITS = ['drm', 'voices', 'ai', 'connection'] as const

/** An illustration of the chapter list an audiobook app shows; the times are not any one book's. */
const CHAPTER_TIMES = ['0:00', '24:10', '51:36']

const MARKS = ['#f7e6a8', '#cfe6c4', '#c9dcf0', '#f2ccd6', '#ddd0ec']

/**
 * The chapters beside the book, in the order the argument goes. Each carries
 * the spread it belongs to; the form changes from one to the next (a
 * headline, plain statements, a panel of samples, a quotation, a row of
 * colours, an index) so the column does not become the same screen twice.
 */
export function Chapters() {
  const t = useTranslations('landing')
  const locale = useLocale()
  return (
    <>
      <section className="ch ch-hero" data-spread="lit" id="top">
        <h1>
          {t('v5.chapters.hero.title')}
        </h1>
        <p className="lead">
          {t('v5.chapters.hero.lead')}
        </p>
        <div className="cta">
          <Link href="/signin" className="btn h-12 press bg-ink text-ground">{t('v5.chapters.hero.start')}</Link>
          <a href="#how" className="glass press btn">{t('v5.chapters.hero.how')}</a>
        </div>
        <p className="fine">{t('v5.chapters.hero.fine')}</p>
      </section>

      <section className="ch ch-not" data-spread="lit" aria-labelledby="not-h">
        <h2 id="not-h">{t('v5.chapters.limits.title')}</h2>
        <ul>
          {LIMITS.map((k) => <li key={k}>{t(`v5.chapters.limits.items.${k}`)}</li>)}
        </ul>
        <p className="fine"><a href="#faq">{t('v5.chapters.limits.faq')}</a></p>
      </section>

      <section className="ch" data-spread="lit" id="why" aria-labelledby="why-h">
        <h2 id="why-h">{t('v5.chapters.why.title')}</h2>
        <p>
          {t('v5.chapters.why.body')}
        </p>
        <p className="answer" data-rise>
          <Ribbon className="h-7 w-[0.6rem]" />
          <span>{t('v5.chapters.why.answer')}</span>
        </p>
      </section>

      <section className="ch" data-spread="maths" aria-labelledby="maths-h">
        <h2 id="maths-h">{t('v5.chapters.maths.title')}</h2>
        <p>{t('v5.chapters.maths.body')}</p>
        <blockquote className="spoken" data-rise>
          <p>{t('v5.chapters.maths.spoken')}</p>
          <footer>{t('v5.chapters.maths.footer')}</footer>
        </blockquote>
      </section>

      <section className="ch" data-spread="code" aria-labelledby="code-h">
        <h2 id="code-h">{t('v5.chapters.code.title')}</h2>
        <p>{t('v5.chapters.code.body')}</p>
      </section>

      <section className="ch" data-spread="lit" id="export" aria-labelledby="export-h">
        <h2 id="export-h">{t('v5.chapters.export.title')}</h2>
        <p>
          {t.rich('v5.chapters.export.body', {
            epub: (c) => <Link href={localizedPath('/read/epub-to-audiobook', locale)}>{c}</Link>,
          })}
        </p>
        <div className="m4b" data-rise>
          <p className="m4b-file">Pride and Prejudice.m4b</p>
          <ol aria-hidden="true">
            {CHAPTER_TIMES.map((time, i) => (
              <li key={time}><span>{t('v5.chapters.export.chapter', { n: i + 1 })}</span><span className="font-band tnum">{time}</span></li>
            ))}
          </ol>
          <p className="m4b-note">{t('v5.chapters.export.footer')}</p>
        </div>
      </section>

      <section className="ch" data-spread="lit" id="features" aria-labelledby="voices-h">
        <h2 id="voices-h">{t('v5.chapters.voices.title')}</h2>
        <p>{t('v5.chapters.voices.body')}</p>
        <Voices />
      </section>

      <section className="ch" data-spread="notes" aria-labelledby="notes-h">
        <h2 id="notes-h">{t('v5.chapters.notes.title')}</h2>
        <p>{t('v5.chapters.notes.body')}</p>
        <p className="marks" data-rise aria-label={t('v5.chapters.notes.marksLabel')}>
          {MARKS.map((c) => <i key={c} style={{ background: c }} />)}
          <span>{t('v5.chapters.notes.marks')}</span>
        </p>
      </section>

      <section className="ch" data-spread="lit" aria-labelledby="rest-h">
        <h2 id="rest-h">{t('v5.chapters.rest.title')}</h2>
        <div className="shelf" data-rise>
          {COVERS.map((c) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={c.id} src={`/shelf/${c.id}.jpg`} alt={c.alt ?? t('v5.chapters.rest.boundClassic')} width={200} height={300} loading="lazy" />
          ))}
        </div>
        <dl className="index">
          {INDEX.map((k) => (
            <div key={k} data-rise>
              <dt>{t(`v5.chapters.rest.index.${k}.term`)}</dt>
              <dd>{t(`v5.chapters.rest.index.${k}.text`)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  )
}
