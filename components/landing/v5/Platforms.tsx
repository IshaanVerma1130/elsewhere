'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ANDROID, APPLE, CHROME, EDGE, LINUX, SAFARI, WINDOWS, type Mark } from './platform-icons'

/** Viewports the frames lay the reader out at, in CSS px. */
const LAPTOP = { width: 1280, height: 800 }
const TABLET = { width: 820, height: 1180 }
const PHONE = { width: 390, height: 844 }

const AHEAD = '300px 0px'

/** A brand mark at a fixed height; its own colours, except Apple's, which follows the text. */
const Logo = ({ m }: { m: Mark }) => (
  <svg viewBox={`0 0 ${m.w} ${m.h}`} height={16} width={(16 * m.w) / m.h} aria-hidden dangerouslySetInnerHTML={{ __html: m.body }} />
)

const OS: { name: string; icon: ReactNode }[] = [
  { name: 'iOS', icon: <Logo m={APPLE} /> },
  { name: 'iPadOS', icon: <Logo m={APPLE} /> },
  { name: 'Android', icon: <Logo m={ANDROID} /> },
  { name: 'macOS', icon: <Logo m={APPLE} /> },
  { name: 'Windows', icon: <Logo m={WINDOWS} /> },
  { name: 'Linux', icon: <Logo m={LINUX} /> },
]

const BROWSERS: { name: string; icon: ReactNode; best?: boolean }[] = [
  { name: 'Chrome', icon: <Logo m={CHROME} />, best: true },
  { name: 'Safari', icon: <Logo m={SAFARI} />, best: true },
  { name: 'Edge', icon: <Logo m={EDGE} /> },
]

/**
 * Where it runs: the sample in the real reader on a laptop, an iPad and a
 * phone (each `/try?embed=1` in a frame, the pattern the hero's neighbours
 * use), then the systems and browsers it is used on. Pictures of the app,
 * not places to use it: frames take no pointer and are hidden from assistive
 * tech, which reads the list below. They mount once the section is near the
 * screen, so none of this loads with the page.
 */
export function Platforms() {
  const t = useTranslations('landing')
  const section = useRef<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const el = section.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setMounted(true)
        observer.disconnect()
      },
      { rootMargin: AHEAD },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <section ref={section} id="platforms" className="sec" aria-labelledby="platforms-h">
      <div className="wrap">
        <div className="sec-head" data-rise>
          <h2 id="platforms-h">{t('v5.platforms.title')}</h2>
          <p>{t('v5.platforms.lead')}</p>
        </div>

        <div className="pf-devices" data-rise>
          <Device kind="laptop" viewport={LAPTOP} src={mounted ? '/try?embed=1&view=pages&theme=warm' : null} title={t('v5.platforms.laptopTitle')} caption={t('v5.platforms.laptop')} />
          <Device kind="tablet" viewport={TABLET} src={mounted ? '/try?embed=1&view=pages&theme=light' : null} title={t('v5.platforms.tabletTitle')} caption={t('v5.platforms.tablet')} />
          <Device kind="phone" viewport={PHONE} src={mounted ? '/try?embed=1&view=scroll&theme=dark' : null} title={t('v5.platforms.phoneTitle')} caption={t('v5.platforms.phone')} />
        </div>

        <div className="pf-lists" data-rise>
          <div>
            <h3>{t('v5.platforms.systems')}</h3>
            <ul className="pf-chips">
              {OS.map((o) => <li key={o.name}>{o.icon}{o.name}</li>)}
            </ul>
          </div>
          <div>
            <h3>{t('v5.platforms.browsers')}</h3>
            <ul className="pf-chips">
              {BROWSERS.map((b) => <li key={b.name}>{b.icon}{b.name}</li>)}
            </ul>
            <p className="pf-note">{t('v5.platforms.note')}</p>
          </div>
        </div>
      </div>
    </section>
  )
}

/** One device: a bezel around a frame laid out at `viewport` and scaled to the bezel's width. */
function Device({
  kind,
  viewport,
  src,
  title,
  caption,
}: {
  kind: 'laptop' | 'tablet' | 'phone'
  viewport: { width: number; height: number }
  src: string | null
  title: string
  caption: string
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const [scale, setScale] = useState(0)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const update = () => setScale(el.clientWidth / viewport.width)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [viewport.width])

  return (
    <figure className={`pf-dev pf-${kind}`}>
      <div className="pf-bezel">
        <div ref={box} className="pf-screen" style={{ aspectRatio: `${viewport.width} / ${viewport.height}` }}>
          {src && scale > 0 ? (
            <iframe
              src={src}
              title={title}
              loading="lazy"
              tabIndex={-1}
              aria-hidden
              className="pf-frame"
              style={{ width: viewport.width, height: viewport.height, transform: `scale(${scale})` }}
            />
          ) : null}
        </div>
      </div>
      {kind === 'laptop' ? <div className="pf-base" aria-hidden /> : null}
      <figcaption>{caption}</figcaption>
    </figure>
  )
}
