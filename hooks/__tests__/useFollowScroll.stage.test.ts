// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { render, renderHook } from '@testing-library/react'
import { useFollowScroll } from '../useFollowScroll'
import { ScrollRootContext } from '@/lib/reader/scroll-root'
import { ReaderStage } from '@/components/landing/stage/ReaderStage'
import { useReaderStore } from '@/stores/readerStore'

function rect(top: number, height: number) {
  return () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top }) as DOMRect
}

beforeEach(() => {
  document.body.innerHTML = ''
  useReaderStore.setState({ following: true })
  vi.stubGlobal('scrollY', 0)
  vi.stubGlobal('innerHeight', 800)
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useFollowScroll in a stage', () => {
  it('following narration inside a stage scrolls the stage, not the window', () => {
    // The landing renders the real reader inside a box on a long page. Its
    // follow used to move the window, so a demo playing below the fold
    // dragged the visitor down the landing page to it.
    const stage = document.createElement('div')
    stage.getBoundingClientRect = rect(200, 400)
    Object.defineProperty(stage, 'clientHeight', { value: 400 })
    const sentence = document.createElement('p')
    sentence.setAttribute('data-testid', 'sentence')
    sentence.setAttribute('data-active', 'true')
    sentence.getBoundingClientRect = rect(900, 24)
    stage.append(sentence)
    document.body.append(stage)

    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ScrollRootContext.Provider, { value: { current: stage } }, children)
    renderHook(() => useFollowScroll('0:0'), { wrapper })

    // The stage's reading area is its own 400px box starting 200px down;
    // its reading line is 36% of that (144px), so the line at 900 needs
    // the stage scrolled by 900 - (200 + 144) = 556.
    expect(stage.scrollTop).toBe(556)
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  it('a stage’s first placement does not scroll the window', () => {
    // Regression: the stage handed its scroller down through state, so on
    // its first commit the reader inside saw no stage, took the window for
    // its scroll root, and its first placement jumped the landing page to
    // wherever the demo's narration was.
    function Reader() {
      useFollowScroll('0:0')
      return createElement('p', { 'data-testid': 'sentence', 'data-active': 'true' }, 'It was a dark night.')
    }
    render(createElement(ReaderStage, { theme: 'light', height: '20rem', label: 'Demo', children: createElement(Reader) }))
    expect(window.scrollTo).not.toHaveBeenCalled()
  })
})
