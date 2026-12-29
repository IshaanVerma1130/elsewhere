import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SpeedControl } from '../SpeedControl'

describe('SpeedControl', () => {
  it('offers the six presets and a custom speed', () => {
    render(<SpeedControl value={1} onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed' }))
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×', 'Custom…'])
  })

  it('shows a custom speed on the pill and ticks Custom', () => {
    render(<SpeedControl value={1.35} onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Playback speed' }).textContent).toContain('1.35×')
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed' }))
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('Custom (1.35×)')
  })

  it('opens a slider for a custom speed and applies each step', () => {
    const onChange = vi.fn()
    render(<SpeedControl value={1} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed' }))
    fireEvent.click(screen.getByRole('option', { name: 'Custom…' }))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), { target: { value: '1.3' } })
    expect(onChange).toHaveBeenLastCalledWith(1.3)
    fireEvent.click(screen.getByRole('button', { name: 'Faster' }))
    expect(onChange).toHaveBeenLastCalledWith(1.05)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the active speed', () => {
    render(<SpeedControl value={1.5} onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Playback speed' }).textContent).toContain('1.5×')
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed' }))
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('1.5×')
  })

  it('reports a numeric speed, not a string', () => {
    const onChange = vi.fn()
    render(<SpeedControl value={1} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Playback speed' }))
    fireEvent.click(screen.getByRole('option', { name: '2×' }))
    expect(onChange).toHaveBeenCalledWith(2)
  })

  it('labels itself for assistive tech', () => {
    render(<SpeedControl value={1} onChange={() => {}} />)
    expect(screen.getByLabelText('Playback speed')).toBeInTheDocument()
  })
})
