import { cancelGlide, glideToElement, glideToRange } from './glide'
import { htmlChapterRange } from './html-chapters'
import { useReaderStore } from '@/stores/readerStore'

/**
 * Takes the reader to a place in the book: a chapter, and an offset into
 * its text. What a link into the book, and anything else that names a
 * place by its text, lands on.
 *
 * Following the narration stops first, or the next sentence would glide
 * the page straight back. A chapter in the book's markup lands on the
 * word itself (a Range); a block-rendered one on the last passage that
 * starts at or before the offset - every passage carries `data-at`.
 */
export function goToPlace(chapterIndex: number, at: number): void {
  const chapter = document.getElementById(`chapter-${chapterIndex}`)
  if (!chapter) return
  cancelGlide()
  useReaderStore.getState().setFollowing(false)
  if (landExactly(chapter, at)) return
  // A chapter far from the reader is not on the page yet: it is fetched as
  // the reader comes near. Go to where it will be, then to the place itself
  // once it has arrived.
  glideToElement(chapter, 0.12)
  let tries = 0
  const timer = window.setInterval(() => {
    tries += 1
    const arrived = document.getElementById(`chapter-${chapterIndex}`)
    if ((arrived && landExactly(arrived, at)) || tries >= ARRIVAL_TRIES) window.clearInterval(timer)
  }, 150)
}

/** How long a chapter is waited for: this many tries, 150 ms apart. */
const ARRIVAL_TRIES = 24

/** Glides to the place in a chapter that is on the page; false when the chapter has not arrived. */
function landExactly(chapter: HTMLElement, at: number): boolean {
  const chapterId = chapter.getAttribute('data-chapter-id')
  if (chapter.hasAttribute('data-html-chapter') && chapterId) {
    const range = htmlChapterRange(chapterId, at, at + 1)
    if (!range) return false
    glideToRange(range, 0.12)
    return true
  }
  let target: HTMLElement | null = null
  for (const piece of chapter.querySelectorAll<HTMLElement>('[data-at]')) {
    if (Number(piece.dataset.at) > at) break
    target = piece
  }
  if (!target) return false
  const landed = target
  glideToElement(landed, 0.12, () => {
    landed.setAttribute('data-flash', '')
    window.setTimeout(() => landed.removeAttribute('data-flash'), 1600)
  })
  return true
}
