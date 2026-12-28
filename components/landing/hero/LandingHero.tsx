import Link from 'next/link'
import { useTranslations } from 'next-intl'
import en from '@/messages/en/landing.json'
import type { Translator } from '@/i18n/types'
import type { SampleBundle } from '@/lib/sample'
import { NoteRef } from '@/components/landing/notes/NoteRef'
import { ThemeScope } from '@/components/landing/stage/ThemeScope'
import { HeroStage } from './HeroStage'
import { SpecStrip } from './SpecStrip'
import { VOICE_COUNT, findCatalogueVoice } from '@/lib/adapters/tts/catalogue'
import './hero.css'

const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/** The page's h1, also the structured data's headline (which stays English). */
export const HERO_TITLE = en.hero.title

function HeroActions() {
  const t = useTranslations('landing')
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <Link
        href="/signin"
        className={`lit press inline-flex h-12 items-center px-6 font-text text-base font-semibold ${FOCUS}`}
      >
        {t('hero.start')}
      </Link>
      <Link
        href="/store"
        className={`press inline-flex h-12 items-center rounded-control border border-rule-strong px-6 font-text text-base font-semibold text-ink hover:bg-ground-sunk ${FOCUS}`}
      >
        {t('hero.browse')}
      </Link>
    </div>
  )
}

/**
 * Names the sample's voice when the bundle records one, so a visitor knows
 * the narration they hear is a voice they will be given, not a showpiece.
 */
function sampleCaption(sample: SampleBundle, t: Translator): string {
  const voice = findCatalogueVoice(sample.voiceId)
  if (!voice) return t('hero.captionPlain')
  return t('hero.captionVoice', { name: voice.name, count: VOICE_COUNT })
}

/**
 * The first screen: what this is, in a sentence, and the thing itself.
 *
 * The pitch, the calls to action, the spec strip and the caption are server
 * HTML, there before any script. The stage below them is the app's real
 * reader and player playing the sample (HeroStage), not a picture of one;
 * its first render is server HTML too, so the text of the book is on the
 * page before the player wakes. With no sample installed the stage is a
 * plain panel in the reader's Paper ground, saying the same thing in words.
 *
 * Carries the page's h1. No label above it.
 */
export function LandingHero({ sample }: { sample: SampleBundle | null }) {
  const t = useTranslations('landing')
  return (
    <section id="hero" tabIndex={-1} aria-labelledby="hero-title" className="outline-none mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-8 sm:pt-20">
      <div className="mx-auto max-w-3xl text-center">
        <h1
          id="hero-title"
          className="text-balance font-display text-[clamp(2.125rem,1.35rem+3.4vw,3.75rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-ink"
        >
          {t('hero.title')}
        </h1>
        <p className="mx-auto mt-5 max-w-[58ch] text-pretty font-text text-[17px] leading-relaxed text-ink-soft sm:text-lg">
          {t.rich('hero.lead', {
            free: () => <NoteRef id="free" />,
            comics: () => <NoteRef id="comics" />,
          })}
        </p>
        <div className="mt-8">
          <HeroActions />
        </div>
      </div>

      <SpecStrip className="mx-auto mt-10 max-w-5xl" />

      <div className="mx-auto mt-10 max-w-5xl">
        {sample ? (
          <>
            <HeroStage sample={sample} />
            <p className="mt-3 text-center font-text text-[13px] text-ink-faint">
              {sampleCaption(sample, t)}
            </p>
          </>
        ) : (
          <ThemeScope theme="light" className="border border-rule px-6 py-12 text-center sm:px-12">
            <p className="mx-auto max-w-[52ch] font-text text-[1.1875rem] leading-[1.75]">
              {t.rich('hero.fallback', { making: () => <NoteRef id="making" first={false} /> })}
            </p>
            <div className="mt-8">
              <HeroActions />
            </div>
          </ThemeScope>
        )}
      </div>
    </section>
  )
}
