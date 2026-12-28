'use client'

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Book, type Spread } from './Book'
import { VOICES, type Voice } from './voice-samples'

type StageState = { voice: Voice; setVoice: (v: Voice) => void }
const StageCtx = createContext<StageState | null>(null)

/** The voice the book's player names; the voices chapter sets it when a visitor auditions one. */
export function useStage(): StageState {
  const ctx = useContext(StageCtx)
  if (!ctx) throw new Error('useStage outside Stage')
  return ctx
}

const SPREADS: Spread[] = ['lit', 'maths', 'code', 'notes']

/**
 * The split stage: the opened book stays in view on one side while the
 * chapters scroll past on the other. Each chapter names the spread it
 * belongs to (`data-spread`); the one crossing the middle of the screen
 * turns the book to it.
 */
export function Stage({ children }: { children: ReactNode }) {
  const [spread, setSpread] = useState<Spread>('lit')
  const [voice, setVoice] = useState<Voice>(VOICES[1])
  const [compact, setCompact] = useState(false)
  const col = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const chapters = Array.from(col.current?.querySelectorAll<HTMLElement>('[data-spread]') ?? [])
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const s = (e.target as HTMLElement).dataset.spread as Spread
          if (e.isIntersecting && SPREADS.includes(s)) setSpread(s)
        }
      },
      { rootMargin: '-48% 0px -48% 0px' },
    )
    chapters.forEach((c) => io.observe(c))
    // On a phone the book shrinks once the first screen has passed, to leave room to read.
    const hero = col.current?.querySelector('.ch-hero')
    const ho = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting), { threshold: 0.2 })
    if (hero) ho.observe(hero)
    return () => {
      io.disconnect()
      ho.disconnect()
    }
  }, [])

  const value = useMemo(() => ({ voice, setVoice }), [voice])

  return (
    <StageCtx.Provider value={value}>
      <div className="stage wrap">
        <div className="stage-book" data-compact={compact}>
          <Book spread={spread} voice={voice} />
        </div>
        <div className="stage-col" ref={col}>{children}</div>
      </div>
    </StageCtx.Provider>
  )
}
