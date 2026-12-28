'use client'

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { Translator } from '@/i18n/types'

const STEPS = ['add', 'voice', 'make', 'read'] as const

const SHELF = [
  { id: '1342', title: 'Pride and Prejudice', by: 'Jane Austen' },
  { id: '215', title: 'The Call of the Wild', by: 'Jack London' },
  { id: '1727', title: 'The Odyssey', by: 'Homer' },
]

const WORDS = 'I am Dracula, and I bid you welcome, Mr. Harker, to my house.'

/** What each step looks like, drawn small and flat from the app's own parts. */
const scenes = (t: Translator): ReactNode[] => [
  <div key="add" className="hw-add">
    {SHELF.map((b) => (
      <div key={b.id} className="hw-book">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/shelf/${b.id}.jpg`} alt="" width={200} height={300} loading="lazy" />
        <b>{b.title}</b>
        <span>{b.by}</span>
        <u>{t('v5.how.scenes.addToLibrary')}</u>
      </div>
    ))}
    <p className="hw-drop">{t('v5.how.scenes.drop')}</p>
  </div>,
  <div key="voice" className="hw-voice">
    <p className="hw-q">{t('v5.how.scenes.chooseVoice')}</p>
    {[['Amy', 'US', false], ['Cori', 'UK', true], ['Joe', 'US', false]].map(([n, a, on]) => (
      <div key={n as string} className="hw-radio" data-on={on as boolean}>{n}<span>{t(`v5.accents.${a as 'US' | 'UK'}`)}</span></div>
    ))}
    <p className="hw-q">{t('v5.how.scenes.whereKept')}</p>
    <div className="hw-radio" data-on="true">{t('v5.how.scenes.onDevice')}<span>{t('v5.how.scenes.onDeviceNote')}</span></div>
    <div className="hw-radio" data-on="false">{t('v5.how.scenes.inAccount')}<span>{t('v5.how.scenes.inAccountNote')}</span></div>
    <span className="lit hw-start">{t('v5.how.scenes.start')}</span>
  </div>,
  <div key="make" className="hw-make">
    <p className="hw-state">{t('v5.how.scenes.making')}</p>
    <p className="hw-pct font-band tnum">38%</p>
    <div className="hw-bar" role="img" aria-label={t('v5.how.scenes.progress')}><b /></div>
    <p className="hw-fact">{t('v5.how.scenes.fact')}</p>
  </div>,
  <div key="read" className="hw-read">
    <p>
      <span className="bk-on" data-playing="true">
        {WORDS.split(' ').map((w, i) => <span key={i} className="bk-w" style={{ '--i': i } as CSSProperties}>{w} </span>)}
      </span>
      Come freely. Go safely; and leave something of the happiness you bring.
    </p>
    <p className="hw-ready"><Check aria-hidden />{t('v5.how.scenes.ready')}</p>
  </div>,
]

/** Four moves, each one a button: pick one and the stage shows it. It walks on by itself until you do. */
export function HowItWorks() {
  const t = useTranslations('landing')
  const [step, setStep] = useState(0)
  const [auto, setAuto] = useState(true)

  useEffect(() => {
    if (!auto || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = window.setInterval(() => setStep((s) => (s + 1) % STEPS.length), 6500)
    return () => window.clearInterval(id)
  }, [auto])

  return (
    <section id="how" className="sec" aria-labelledby="how-h">
      <div className="wrap">
        <div className="sec-head" data-rise>
          <h2 id="how-h">{t('v5.how.title')}</h2>
          <p>{t('v5.how.lead')}</p>
        </div>
        <div className="how">
          <ol className="how-steps" data-rise>
            {STEPS.map((id, i) => (
              <li key={id}>
                <button
                  type="button"
                  className="how-step press"
                  aria-current={step === i ? 'step' : undefined}
                  onClick={() => { setAuto(false); setStep(i) }}
                >
                  <span className="how-n font-band tnum">{i + 1}</span>
                  <span><span className="how-t">{t(`v5.how.steps.${id}.title`)}</span><span className="how-d">{t(`v5.how.steps.${id}.text`)}</span></span>
                </button>
              </li>
            ))}
          </ol>
          <div className="how-stage bg-ground shadow-float" data-rise onMouseEnter={() => setAuto(false)}>
            <div className="how-top"><span>{t(`v5.how.steps.${STEPS[step]}.tag`)}</span><span className="font-band tnum">{step + 1} / {STEPS.length}</span></div>
            <div key={step} className="how-scene" aria-live="polite">{scenes(t)[step]}</div>
          </div>
        </div>
      </div>
    </section>
  )
}
