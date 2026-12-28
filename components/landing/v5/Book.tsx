'use client'

import { useEffect, useState, type CSSProperties } from 'react'
import { Pause, Play, StickyNote, Underline } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { BookRibbon } from './BookRibbon'
import type { Voice } from './voice-samples'

export type Spread = 'lit' | 'maths' | 'code' | 'notes'

const SENTENCE = 'Left Munich at 8:35 P.M., on 1st May, arriving at Vienna early next morning;'
const SWATCHES = ['#f7e6a8', '#cfe6c4', '#c9dcf0', '#f2ccd6', '#ddd0ec']

function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(' ').map((w, i) => (
        <span key={i} className="bk-w" style={{ '--i': i } as CSSProperties}>{w} </span>
      ))}
    </>
  )
}

/** A passage's clock, mm:ss, in the tabular figures a transport uses. */
function clock(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The opened book: oxblood cloth, a foil frame, two paper pages and a bookmark ribbon,
 * with the app's glass player pill laid over its lower edge. The text on the
 * page is dimmed except the sentence being spoken, and the spoken word is
 * underlined: the reader's own way of painting narration, drawn here as a
 * small flat model, not a capture.
 */
export function Book({ spread, voice }: { spread: Spread; voice: Voice }) {
  const tr = useTranslations('landing')
  const [playing, setPlaying] = useState(true)
  const [t, setT] = useState(14)

  useEffect(() => {
    if (!playing || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = window.setInterval(() => setT((s) => (s + 1) % 52), 1000)
    return () => window.clearInterval(id)
  }, [playing])

  return (
    <div className="bk" data-spread={spread} data-playing={playing}>
      <div className="bk-board" role="img" aria-label={tr(`v5.book.labels.${spread}`)}>
        <BookRibbon className="bk-ribbon" />
        <div className="bk-pages" aria-hidden="true">
          <span className="bk-sheet l" />
          <span className="bk-sheet r" />

          <div className="bk-spread sp-lit narr">
            <div className="bk-text">
              <p className="bk-h">Jonathan Harker’s Journal</p>
              <p className="bk-sub">(Kept in shorthand.)</p>
              <p>Chapter I</p>
              <p>3 May. Bistritz.</p>
            </div>
            <div className="bk-text">
              <p>
                <span className="bk-on"><Words text={SENTENCE} /></span>
                should have arrived at 6:46, but train was an hour late. Buda-Pesth seems a wonderful place, from the glimpse which I got of it from the train and the little I could walk through the streets.
              </p>
            </div>
          </div>

          <div className="bk-spread sp-maths narr">
            <div className="bk-text">
              <p className="bk-h">3.2 The quadratic formula</p>
              <p className="bk-sub">Algebra, chapter 3</p>
              <p>Every quadratic equation, ax² + bx + c = 0, can be solved by completing the square. Doing it once, in general, gives a formula that works for all of them.</p>
              <p>The discriminant, b² − 4ac, tells you before you start how many real roots to expect.</p>
            </div>
            <div className="bk-text">
              <p>The two roots are</p>
              <div className="bk-eq">
                <span className="bk-on">
                  <span>x =</span>
                  <span className="bk-frac">
                    <span>−b ± <span className="bk-rad">√(b² − 4ac)</span></span>
                    <span>2a</span>
                  </span>
                </span>
              </div>
              <p>Substitute the coefficients and simplify.</p>
            </div>
          </div>

          <div className="bk-spread sp-code">
            <div className="bk-text full">
              <p className="bk-h">Summarising a sample</p>
              <p className="bk-sub">Statistics in Python, chapter 2</p>
              <p>The simplest summary of a sample is its mean. Add the values and divide by how many there are:</p>
              <pre className="bk-code"><span className="k">def</span> <span className="f">mean</span>(xs):{'\n'}    <span className="k">return</span> <span className="b">sum</span>(xs) / <span className="b">len</span>(xs)</pre>
            </div>
            <div className="bk-text full">
              <p>Table 2.1 shows the mean as the sample grows:</p>
              <table className="bk-tbl">
                <thead><tr><th>n</th><th>mean</th></tr></thead>
                <tbody><tr><td>10</td><td>4.2</td></tr><tr><td>20</td><td>4.6</td></tr></tbody>
              </table>
            </div>
          </div>

          <div className="bk-spread sp-notes">
            <div className="bk-text full">
              <p className="bk-h">Jonathan Harker’s Journal</p>
              <p className="bk-sub">(Kept in shorthand.)</p>
              <p>Chapter I</p>
              <p>3 May. Bistritz.</p>
            </div>
            <div className="bk-text full">
              <div className="bk-pop glass">
                {SWATCHES.map((c) => <i key={c} style={{ background: c }} />)}
                <b /><Underline /><StickyNote />
              </div>
              <p>
                <span className="bk-mark">The impression I had was that we were leaving the West and entering the East;</span>{' '}
                the most western of splendid bridges over the Danube, which is here of noble width and depth, took us among the traditions of Turkish rule.
              </p>
              <p className="bk-note">Check this against the map in chapter 2.</p>
            </div>
          </div>
        </div>
      </div>

      <div className="bk-pill glass">
        <button
          type="button"
          className="bk-play press"
          aria-label={playing ? tr('v5.book.pause') : tr('v5.book.play')}
          aria-pressed={playing}
          onClick={() => setPlaying((p) => !p)}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </button>
        <span className="bk-meta">
          <b>Dracula</b>
          <span>{voice.name} · {tr(`v5.accents.${voice.accent}`)}</span>
        </span>
        <span className="bk-time font-band tnum">{clock(t)}</span>
      </div>
    </div>
  )
}
