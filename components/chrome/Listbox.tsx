'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { usePresence } from '@/hooks/usePresence'

export type ListboxOption<V extends string | number> = {
  value: V
  label: string
  hint?: string
  /** A small mark after the label, such as where a voice is generated (VoiceSelector's CPU/GPU). */
  badge?: ReactNode
  /** The full name for assistive tech, when the visible text leans on its group heading. */
  name?: string
}
export type ListboxGroup<V extends string | number> = { label?: string; options: ListboxOption<V>[] }

/**
 * The one dropdown in the product.
 *
 * Native <select> lists are drawn by the browser, wherever it likes and in
 * its own type: the speed list opened mid-page on a phone, and the voice
 * list looked like it belonged to another app. This draws its list next to
 * the control that opened it - up from the transport, down in a sheet - in
 * the product's own type, with the chosen value ticked.
 *
 * It keeps what the native control gave for free: a button labelled by its
 * <label>, a listbox of options (grouped where the list is), arrow keys,
 * Home/End, type-to-jump, Enter/Space to choose, Escape to close and focus
 * returned to the button. Keys are kept inside it, because the page reads
 * Space as play and arrows as "scrolled away from the narration".
 */
export function Listbox<V extends string | number>({
  id,
  value,
  onChange,
  groups,
  disabled,
  side = 'down',
  align = 'start',
  listClassName = '',
  className = '',
  children,
  tip,
  label,
  inline = false,
}: {
  /** The button's id, so a <label htmlFor> names it. */
  id?: string
  value: V
  onChange: (value: V) => void
  groups: ListboxGroup<V>[]
  disabled?: boolean
  /** Which way the list opens. */
  side?: 'up' | 'down'
  align?: 'start' | 'end'
  listClassName?: string
  className?: string
  /** What the closed button shows; defaults to the chosen option's label. */
  children?: ReactNode
  tip?: string
  /** An accessible name, where no <label> points at the button. */
  label?: string
  /**
   * Open the list in the flow, under the button, rather than floating over
   * the page. For a list inside a container that clips its overflow (a
   * Studio step, which hides overflow to animate its height): floating, the
   * list was cut to a sliver; in the flow, the container grows to hold it.
   */
  inline?: boolean
}) {
  const [open, setOpen] = useState(false)
  const list = usePresence<HTMLDivElement>(open, { direction: side === 'up' ? 'down' : 'up' })
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const typed = useRef({ text: '', at: 0 })

  const all = groups.flatMap((g) => g.options)
  const grouped = groups.some((g) => g.label)
  const chosen = all.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    // Land on the chosen option, scrolled into view in a long list.
    const selected = wrap.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
    selected?.focus({ preventScroll: true })
    if (selected && typeof selected.scrollIntoView === 'function') selected.scrollIntoView({ block: 'nearest' })
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const choose = (v: V) => {
    onChange(v)
    setOpen(false)
    trigger.current?.focus()
  }

  const options = () =>
    Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])

  const onListKey = (e: React.KeyboardEvent) => {
    const items = options()
    const at = items.indexOf(document.activeElement as HTMLElement)
    const move = (i: number) => {
      e.preventDefault()
      items[Math.max(0, Math.min(items.length - 1, i))]?.focus()
    }
    e.stopPropagation()
    switch (e.key) {
      case 'ArrowDown':
        return move(at + 1)
      case 'ArrowUp':
        return move(at - 1)
      case 'Home':
        return move(0)
      case 'End':
        return move(items.length - 1)
      case 'Escape':
        e.preventDefault()
        setOpen(false)
        trigger.current?.focus()
        return
      case 'Tab':
        setOpen(false)
        return
      case 'Enter':
      case ' ': {
        e.preventDefault()
        const hit = all[at]
        if (hit) choose(hit.value)
        return
      }
      default:
        // Type to jump: "br" goes to the first option starting "Br".
        if (e.key.length === 1 && /\S/.test(e.key)) {
          const now = Date.now()
          typed.current.text = (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase()
          typed.current.at = now
          const i = all.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text))
          if (i >= 0) move(i)
        }
    }
  }

  return (
    <div ref={wrap} className="relative min-w-0">
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        data-value={String(value)}
        data-tip={tip}
        data-tip-side={tip ? (side === 'up' ? 'top' : undefined) : undefined}
        data-tip-align={tip ? align : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            setOpen(true)
          }
        }}
        className={`press flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-control border border-rule pl-3 pr-3 text-left font-text text-[0.9375rem] text-ink disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      >
        <span className="min-w-0 truncate">{children ?? chosen?.label ?? String(value)}</span>
        <ChevronDown
          aria-hidden
          className={`h-3.5 w-3.5 shrink-0 text-ink-faint transition-transform duration-300 ease-[var(--ease-out)] ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {list.mounted ? (
        <div
          ref={list.ref}
          id={listId}
          role="listbox"
          onKeyDown={onListKey}
          className={`${
            inline
              ? 'm-pop relative mt-2 max-h-[min(26rem,60vh)]'
              : `${side === 'up' ? 'm-pop-up bottom-full mb-2' : 'm-pop top-full mt-2'} ${
                  align === 'end' ? 'right-0' : 'left-0'
                } absolute z-50 max-h-80`
          } listbox-scroll min-w-full overflow-y-auto overscroll-contain rounded-float border border-rule bg-ground shadow-float ${
            grouped ? 'px-1 pb-1' : 'p-1'
          } ${listClassName}`}
        >
          {groups.map((g, gi) => (
            <div
              key={g.label ?? gi}
              role={g.label ? 'group' : undefined}
              aria-label={g.label}
              className={g.label && gi > 0 ? 'mt-1' : ''}
            >
              {/* The group's name as a filled band across the list, pinned
                  to the top while its options scroll under it - so a long
                  list of voices reads as sections at a glance, and the
                  section you are in is always named. Active Ground, which
                  steps away from the page in either theme. */}
              {g.label ? (
                <p
                  aria-hidden
                  className="sticky top-0 z-10 -mx-1 mb-1 bg-ground-active px-3.5 py-1.5 font-text text-[0.8125rem] font-semibold text-ink shadow-[0_1px_0_var(--rule)]"
                >
                  {g.label}
                </p>
              ) : null}
              {g.options.map((o) => {
                const isChosen = o.value === value
                return (
                  <div
                    key={String(o.value)}
                    role="option"
                    aria-label={o.name}
                    aria-selected={isChosen}
                    data-value={String(o.value)}
                    tabIndex={isChosen ? 0 : -1}
                    onClick={() => choose(o.value)}
                    // Focus is shown inside the row - a fill and a Reading Blue
                    // rule at its left edge - rather than the page's 2px ring,
                    // which boxed the chosen voice the moment the list opened.
                    className={`flex min-h-9 cursor-pointer items-center justify-between gap-6 rounded-control px-2.5 py-1.5 font-text text-[0.9375rem] transition-colors duration-150 hover:bg-ground-sunk focus-visible:bg-ground-sunk focus-visible:shadow-[inset_2px_0_0_var(--focus)] focus-visible:outline-none ${
                      isChosen ? 'font-semibold text-ink' : 'text-ink-soft'
                    }`}
                  >
                    <span className="min-w-0">
                      {o.label}
                      {o.badge ? <span className="ml-2 align-[0.0625rem]">{o.badge}</span> : null}
                      {o.hint ? <span className="font-normal text-ink-faint"> — {o.hint}</span> : null}
                    </span>
                    {isChosen ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-reading" /> : null}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
