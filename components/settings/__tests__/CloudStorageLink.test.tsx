import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import { CloudStorageLink } from '../CloudStorageLink'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))

beforeEach(() => replace.mockClear())

describe('the old /settings#cloud-storage link', () => {
  // Cloud storage moved to Account. A hash never reaches the server, so an
  // old tab or the previous build's link lands on Settings and has to be
  // sent on from the browser, or it ends on a page that no longer has it.
  it('is sent on to Account, and a plain Settings visit is left alone', () => {
    window.location.hash = '#cloud-storage'
    render(<CloudStorageLink />)
    expect(replace).toHaveBeenCalledWith('/account#cloud-storage')

    replace.mockClear()
    window.location.hash = ''
    render(<CloudStorageLink />)
    expect(replace).not.toHaveBeenCalled()
  })
})
