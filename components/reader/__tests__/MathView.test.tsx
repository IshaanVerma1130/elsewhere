import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { MathView } from '../MathView'

describe('MathView', () => {
  it('draws the formula in a shadow root from allowed MathML only', () => {
    // The page's text (what selection and marks measure) must not gain the
    // formula's symbols, and stored markup is untrusted.
    const { container } = render(<MathView mathml={'<math display="block"><mi href="javascript:x" onclick="x()">x</mi><mtext>y</mtext><script>z</script></math>'} />)
    const host = container.querySelector('[data-math]')!
    expect(host.textContent).toBe('')
    const mi = host.shadowRoot!.querySelector('mi')!
    expect(mi.textContent).toBe('x')
    expect(mi.getAttributeNames()).toEqual([])
    expect(host.shadowRoot!.querySelector('script')).toBeNull()
    expect(host.className).toContain('block')
  })
})
