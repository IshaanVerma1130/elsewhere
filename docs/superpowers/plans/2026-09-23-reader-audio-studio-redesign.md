# Reader & Audio Studio Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the eBook Reader and Audio Synthesis view (`/books/[id]`) by decoupling heavy synthesis and voice controls into a slide-out drawer, replacing above-the-fold clutter with a slim letterpress ribbon, categorizing Kokoro voices into grouped optgroups, and safely relocating destructive book deletion.

**Architecture:** The synthesis engine in `SynthesisPanel.tsx` retains sole ownership of the Web Worker, runner, `AbortController`, `useWakeLock`, and interrupted-run recovery, while exposing a remote control handle via `useSynthesisStore`. A new `AudioStudioDrawer.tsx` component renders an accessible slide-out sheet (`dialog`) holding categorized voice pickers, live hardware/engine telemetry, batch synthesis options, and danger zones. The on-page reader surface is uncluttered: `TopBand` carries a unified status pill and `Stop` button, `SynthesisPanel` renders as a slim letterpress ribbon, and destructive `DeleteBook` is moved into `MoreMenu`.

**Architecture Diagram:**

```mermaid
graph TD
    subgraph Page["app/books/[id]/page.tsx"]
        TB[TopBand] --> HG[HeadGenerate - Status Pill & Stop]
        TB --> MM[MoreMenu - Settings, Theme, SignOut, DeleteBook]
        
        SP[SynthesisPanel - Engine & Ribbon] --> NR[Slim Narration Ribbon]
        SP --> ASD[AudioStudioDrawer - Modal/Sheet]
        
        ASD --> VS[VoiceSelector with Optgroups]
        ASD --> VA[VoiceAudition Clip Player]
        ASD --> DZ[Danger Zone - DeleteBook & Clear Cache]
        
        MR[Main Reading Canvas] --> CN[ChapterNav Sidebar]
        MR --> RWH[ReaderWithHighlight]
        
        PB[PlayerBar & ExportControls Dock]
    end
    
    SP -- registers handle --> SS[useSynthesisStore]
    HG -- reads handle & triggers drawer/stop --> SS
    SP -- writes audio chunks --> LA[LocalAudioProvider / IndexedDB]
    RWH -- reads audio markers --> LA
```

**Tech Stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Vitest, Testing Library, Zustand (`useSynthesisStore`, `usePlayerStore`), Lucide Icons.

**Spec:** [`docs/superpowers/specs/2026-09-23-reader-audio-studio-redesign.md`](/docs/superpowers/specs/2026-09-23-reader-audio-studio-redesign.md)

## Global Constraints

- **Design System:** Strict adherence to *Paperback Read-Along* (`DESIGN.md`): dark carbon ground (`#15130f`), warm bone ink (`#ece7dc`), sharp `0px` corners, hairline rules (`#33302a` / `#4c483f`).
- **Engine Integrity:** Never duplicate or relocate the runner, Web Worker, or wake-lock state outside `SynthesisPanel`. Remote controls must operate exclusively via `useSynthesisStore`.
- **Audio Storage Safety:** Audio blobs in browser mode stream directly to `LocalAudioProvider` (IndexedDB). Existing passages are partitioned by `(bookId, providerId, voiceId)` and must never be cleared on voice switch.
- **Accessibility:** Drawers and menus must support keyboard escape (`Escape`), click-outside dismissal, ARIA attributes (`aria-modal`, `role="dialog"`, `aria-expanded`), and correct focus management.
- **Test Integrity:** All 81 existing tests across 10 test suites must remain green, and new components must carry 100% unit test coverage.

---

### Task 1: VoiceSelector Categorization with Optgroups

**Files:**
- Create: `components/player/__tests__/VoiceSelector.test.tsx`
- Modify: `components/player/VoiceSelector.tsx`

**Interfaces:**
- Consumes: `voices: Voice[]`, `value: string`, `onChange: (id: string) => void`, `providerId: string`
- Produces: Enhanced `<select>` with `<optgroup>` categories (American Female, American Male, British Female, British Male, or Provider Voices)

- [ ] **Step 1: Write the failing unit test for VoiceSelector grouping**

```tsx
// components/player/__tests__/VoiceSelector.test.tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { VoiceSelector } from '../VoiceSelector'
import { KOKORO_VOICES } from '@/lib/adapters/tts/kokoro-voices'

describe('VoiceSelector grouping', () => {
  it('renders Kokoro voices categorized into optgroups', () => {
    const onChange = vi.fn()
    render(
      <VoiceSelector
        voices={KOKORO_VOICES}
        value="af_heart"
        onChange={onChange}
        providerId="kokoro"
      />
    )

    const americanFemaleGroup = screen.getByRole('group', { name: /American Female/i })
    expect(americanFemaleGroup).toBeDefined()
    expect(screen.getByRole('option', { name: /Heart — American female, warm/i })).toBeDefined()

    const americanMaleGroup = screen.getByRole('group', { name: /American Male/i })
    expect(americanMaleGroup).toBeDefined()
    expect(screen.getByRole('option', { name: /Adam — American male, steady/i })).toBeDefined()

    const britishFemaleGroup = screen.getByRole('group', { name: /British Female/i })
    expect(britishFemaleGroup).toBeDefined()

    const britishMaleGroup = screen.getByRole('group', { name: /British Male/i })
    expect(britishMaleGroup).toBeDefined()
  })

  it('triggers onChange when a new voice is selected', () => {
    const onChange = vi.fn()
    render(
      <VoiceSelector
        voices={KOKORO_VOICES}
        value="af_heart"
        onChange={onChange}
        providerId="kokoro"
      />
    )

    const select = screen.getByRole('combobox', { name: /Voice/i })
    fireEvent.change(select, { target: { value: 'bm_george' } })
    expect(onChange).toHaveBeenCalledWith('bm_george')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/player/__tests__/VoiceSelector.test.tsx`  
Expected: FAIL with missing optgroups.

- [ ] **Step 3: Implement categorized optgroups in VoiceSelector.tsx**

Update [`components/player/VoiceSelector.tsx`](/components/player/VoiceSelector.tsx):

```tsx
'use client'

import { useMemo } from 'react'
import type { Voice } from '@/lib/adapters/tts/types'
import { SelectField, SELECT_CLASS, FIELD_LABEL } from '@/components/chrome/Field'
import { VoiceAudition } from '@/components/player/VoiceAudition'

export function VoiceSelector({
  voices,
  value,
  onChange,
  disabled,
  providerId,
  id = 'voice',
}: {
  voices: Voice[]
  value: string
  onChange: (voiceId: string) => void
  disabled?: boolean
  providerId: string
  id?: string
}) {
  const groups = useMemo(() => {
    if (providerId === 'kokoro') {
      const af = voices.filter((v) => v.id.startsWith('af_'))
      const am = voices.filter((v) => v.id.startsWith('am_'))
      const bf = voices.filter((v) => v.id.startsWith('bf_'))
      const bm = voices.filter((v) => v.id.startsWith('bm_'))
      return [
        { label: 'American Female', voices: af },
        { label: 'American Male', voices: am },
        { label: 'British Female', voices: bf },
        { label: 'British Male', voices: bm },
      ].filter((g) => g.voices.length > 0)
    }
    return [{ label: 'Voices', voices }]
  }, [voices, providerId])

  return (
    <div className="flex items-end gap-2">
      <SelectField
        label={
          <label htmlFor={id} className={FIELD_LABEL}>
            Voice
          </label>
        }
      >
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={`${SELECT_CLASS} max-w-[16rem]`}
        >
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.voices.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.name} — {voice.description}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </SelectField>
      <VoiceAudition
        providerId={providerId}
        voiceId={value}
        voiceName={voices.find((v) => v.id === value)?.name ?? value}
      />
    </div>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/player/__tests__/VoiceSelector.test.tsx`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/player/VoiceSelector.tsx components/player/__tests__/VoiceSelector.test.tsx
git commit -m "feat(player): categorize Kokoro voices into optgroups"
```

---

### Task 2: AudioStudioDrawer Component

**Files:**
- Create: `components/synthesis/AudioStudioDrawer.tsx`
- Create: `components/synthesis/__tests__/AudioStudioDrawer.test.tsx`

**Interfaces:**
- Consumes:
  - `open: boolean`
  - `onClose: () => void`
  - `bookTitle: string`
  - `ready: number`
  - `total: number`
  - `running: boolean`
  - `voices: Voice[]`
  - `voiceId: string`
  - `onVoiceChange: (v: string) => void`
  - `providerId: string`
  - `modelSizeLabel: string`
  - `modelCached: boolean`
  - `onStart: () => void`
  - `onStop: () => void`
  - `deleteBookNode?: React.ReactNode`
- Produces: Accessible slide-out dialog sheet with voice options, synthesis actions, hardware telemetry, and danger zone.

- [ ] **Step 1: Write the failing unit tests for AudioStudioDrawer**

```tsx
// components/synthesis/__tests__/AudioStudioDrawer.test.tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { AudioStudioDrawer } from '../AudioStudioDrawer'
import { KOKORO_VOICES } from '@/lib/adapters/tts/kokoro-voices'

describe('AudioStudioDrawer', () => {
  const baseProps = {
    open: true,
    onClose: vi.fn(),
    bookTitle: 'The New Trading for a Living',
    ready: 23,
    total: 1105,
    running: false,
    voices: KOKORO_VOICES,
    voiceId: 'af_heart',
    onVoiceChange: vi.fn(),
    providerId: 'kokoro',
    modelSizeLabel: '92.4MB',
    modelCached: true,
    onStart: vi.fn(),
    onStop: vi.fn(),
  }

  it('renders studio header, telemetry, and per-voice storage callout', () => {
    render(<AudioStudioDrawer {...baseProps} />)
    expect(screen.getByRole('dialog', { name: /Audio Studio/i })).toBeDefined()
    expect(screen.getByText(/23 of 1,105/i)).toBeDefined()
    expect(screen.getByText(/Audio is saved per voice/i)).toBeDefined()
    expect(screen.getByText(/92.4MB/i)).toBeDefined()
  })

  it('calls onClose when close button is clicked', () => {
    const onClose = vi.fn()
    render(<AudioStudioDrawer {...baseProps} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /Close Audio Studio/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('triggers onStart when Generate Remaining button is clicked', () => {
    const onStart = vi.fn()
    render(<AudioStudioDrawer {...baseProps} onStart={onStart} />)
    fireEvent.click(screen.getByRole('button', { name: /Generate remaining/i }))
    expect(onStart).toHaveBeenCalled()
  })

  it('shows Stop button and active progress while running', () => {
    const onStop = vi.fn()
    render(<AudioStudioDrawer {...baseProps} running={true} onStop={onStop} />)
    const stopBtn = screen.getByRole('button', { name: /Stop synthesis/i })
    expect(stopBtn).toBeDefined()
    fireEvent.click(stopBtn)
    expect(onStop).toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/synthesis/__tests__/AudioStudioDrawer.test.tsx`  
Expected: FAIL with module not found.

- [ ] **Step 3: Implement AudioStudioDrawer.tsx**

Create [`components/synthesis/AudioStudioDrawer.tsx`](/components/synthesis/AudioStudioDrawer.tsx):

```tsx
'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Loader2, Sparkles, Cpu, HardDrive, ShieldAlert, ChevronDown, ChevronUp } from 'lucide-react'
import type { Voice } from '@/lib/adapters/tts/types'
import { VoiceSelector } from '@/components/player/VoiceSelector'

export function AudioStudioDrawer({
  open,
  onClose,
  bookTitle,
  ready,
  total,
  running,
  voices,
  voiceId,
  onVoiceChange,
  providerId,
  modelSizeLabel,
  modelCached,
  onStart,
  onStop,
  deleteBookNode,
}: {
  open: boolean
  onClose: () => void
  bookTitle: string
  ready: number
  total: number
  running: boolean
  voices: Voice[]
  voiceId: string
  onVoiceChange: (next: string) => void
  providerId: string
  modelSizeLabel: string
  modelCached: boolean
  onStart: () => void
  onStop: () => void
  deleteBookNode?: ReactNode
}) {
  const [dangerOpen, setDangerOpen] = useState(false)
  const drawerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const remaining = Math.max(0, total - ready)
  const pct = total > 0 ? Math.round((ready / total) * 100) : 0

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Audio Studio"
      className="fixed inset-0 z-50 flex justify-end bg-ink/60 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={drawerRef}
        className="relative flex h-full w-full max-w-lg flex-col border-l border-rule-strong bg-ground p-6 shadow-2xl overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-rule pb-4">
          <div>
            <h2 className="font-band text-[11px] font-bold uppercase tracking-[0.18em] text-ink-faint">
              Audio Studio · On-Device Synthesis
            </h2>
            <p className="mt-1 font-serif text-lg font-semibold text-ink line-clamp-1">
              {bookTitle}
            </p>
            <p className="mt-0.5 font-band text-xs text-ink-soft tnum">
              {ready} of {total} passages ready · {pct}% of book
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Audio Studio"
            className="grid h-8 w-8 place-items-center rounded-sm border border-rule text-ink-soft transition-colors hover:border-rule-strong hover:text-ink"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>

        {/* Voice Selection Section */}
        <div className="mt-6 border-b border-rule pb-6">
          <h3 className="font-band text-[11px] font-bold uppercase tracking-[0.14em] text-ink-faint">
            Voice & Dialect
          </h3>
          <div className="mt-3">
            <VoiceSelector
              voices={voices}
              value={voiceId}
              onChange={onVoiceChange}
              disabled={running}
              providerId={providerId}
              id="studio-voice"
            />
          </div>
          <div className="mt-3 border-l-2 border-rule-strong pl-3">
            <p className="text-xs leading-relaxed text-ink-soft">
              Audio is saved per voice in your browser cache. Switching voices does not erase your{' '}
              <span className="font-semibold text-ink tnum">{ready}</span> generated passages under other voices.
            </p>
          </div>
        </div>

        {/* Synthesis Actions & Progress */}
        <div className="mt-6 border-b border-rule pb-6">
          <h3 className="font-band text-[11px] font-bold uppercase tracking-[0.14em] text-ink-faint">
            Generation Controls
          </h3>

          <div className="mt-4 flex flex-col gap-3">
            {running ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm border border-failed bg-failed px-4 py-2 font-band text-sm font-semibold text-ground transition-opacity hover:opacity-90"
              >
                <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                Stop synthesis
              </button>
            ) : (
              <button
                type="button"
                onClick={onStart}
                disabled={remaining === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-ink px-4 py-2 font-band text-sm font-semibold text-ground transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Sparkles aria-hidden className="h-4 w-4" />
                {remaining === 0 ? 'Book fully generated' : `Generate remaining (${remaining} passages)`}
              </button>
            )}

            {/* Progress bar */}
            <div className="mt-1">
              <div
                role="progressbar"
                aria-label="Synthesis progress"
                aria-valuenow={ready}
                aria-valuemin={0}
                aria-valuemax={total}
                className="relative h-2 w-full overflow-hidden bg-ground-sunk"
              >
                <div
                  className="h-full bg-cut transition-[width] duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Hardware & Storage Telemetry */}
        <div className="mt-6 border-b border-rule pb-6">
          <h3 className="font-band text-[11px] font-bold uppercase tracking-[0.14em] text-ink-faint">
            Engine & Device Telemetry
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div className="border border-rule p-2.5">
              <div className="flex items-center gap-1.5 text-ink-faint">
                <Cpu aria-hidden className="h-3.5 w-3.5" />
                <span>Backend Engine</span>
              </div>
              <p className="mt-1 font-semibold text-ink font-band">WebGPU / ONNX</p>
            </div>
            <div className="border border-rule p-2.5">
              <div className="flex items-center gap-1.5 text-ink-faint">
                <HardDrive aria-hidden className="h-3.5 w-3.5" />
                <span>Model State</span>
              </div>
              <p className="mt-1 font-semibold text-ink font-band">
                {modelCached ? `Cached (${modelSizeLabel})` : `Download (${modelSizeLabel})`}
              </p>
            </div>
          </div>
          <p className="mt-2 text-xs text-ink-soft">
            Screen keep-awake stays engaged during synthesis to prevent device sleep.
          </p>
        </div>

        {/* Danger Zone */}
        <div className="mt-6 pt-2">
          <button
            type="button"
            onClick={() => setDangerOpen((v) => !v)}
            className="flex w-full items-center justify-between font-band text-xs font-semibold text-ink-faint transition-colors hover:text-ink"
          >
            <span className="flex items-center gap-1.5 text-failed">
              <ShieldAlert aria-hidden className="h-3.5 w-3.5" />
              Danger Zone
            </span>
            {dangerOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {dangerOpen && (
            <div className="mt-3 border border-rule p-3">
              <p className="text-xs text-ink-soft">
                Manage stored passages and book deletion safely.
              </p>
              <div className="mt-3">
                {deleteBookNode}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/synthesis/__tests__/AudioStudioDrawer.test.tsx`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/synthesis/AudioStudioDrawer.tsx components/synthesis/__tests__/AudioStudioDrawer.test.tsx
git commit -m "feat(synthesis): add AudioStudioDrawer component with telemetry and controls"
```

---

### Task 3: SynthesisPanel Slim Ribbon & Drawer Integration

**Files:**
- Modify: `components/synthesis/SynthesisPanel.tsx`
- Modify: `components/synthesis/__tests__/SynthesisPanel.test.tsx`

**Interfaces:**
- Consumes: same props (`bookId`, `chunkIds`, `initialProgress`, `providerId`, `initialVoiceId`, `chapterStarts`, optional `bookTitle`, optional `deleteBookNode`)
- Produces: Slim letterpress ribbon on page with `AudioStudioDrawer` trigger and live sync to `useSynthesisStore`.

- [ ] **Step 1: Write the failing test for SynthesisPanel slim ribbon**

Verify in `components/synthesis/__tests__/SynthesisPanel.test.tsx` that the slim ribbon renders the letterpress narration status, the single Generate button, and the `Audio Studio ▾` button which toggles the drawer.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`  
Expected: Tests fail where old 200px admin layout was expected.

- [ ] **Step 3: Update SynthesisPanel.tsx**

Update [`components/synthesis/SynthesisPanel.tsx`](/components/synthesis/SynthesisPanel.tsx):
- Keep all existing state, hooks, workers, wake lock, and `setHandle` calls.
- Render the slim ribbon:
  - Narration header label
  - `voiced.label · formatMinutes(voiced.readyMs) ready to play`
  - Single `Generate audio` button (or `Stop` when running)
  - `Audio Studio & Voice ▾` trigger
- Mount `AudioStudioDrawer` passing `open={studioOpen}`, `onClose={() => setStudioOpen(false)}`, and voice/engine callbacks.

- [ ] **Step 4: Run tests to verify all pass**

Run: `npx vitest run components/synthesis/__tests__/SynthesisPanel.test.tsx`  
Expected: All 37 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add components/synthesis/SynthesisPanel.tsx components/synthesis/__tests__/SynthesisPanel.test.tsx
git commit -m "feat(synthesis): convert SynthesisPanel to slim ribbon with AudioStudioDrawer"
```

---

### Task 4: HeadGenerate & TopBand Unification

**Files:**
- Modify: `components/chrome/HeadGenerate.tsx`
- Modify: `components/chrome/__tests__/HeadGenerate.test.tsx`
- Modify: `components/chrome/TopBand.tsx`

**Interfaces:**
- Consumes: `useSynthesisStore((s) => s.handle)`
- Produces: Clean status pill in TopBand that toggles Audio Studio drawer when clicked; transitions to live progress readout with `Stop` button when running.

- [ ] **Step 1: Write test for HeadGenerate status pill behavior**

Update `components/chrome/__tests__/HeadGenerate.test.tsx` to assert that:
- When idle and handle exists, it renders a sleek status pill (`11 min voiced · 2% · Studio`).
- When running, it displays the spinner, passage numbers, and `Stop` button.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/chrome/__tests__/HeadGenerate.test.tsx`  
Expected: FAIL.

- [ ] **Step 3: Implement HeadGenerate and TopBand updates**

Update [`components/chrome/HeadGenerate.tsx`](/components/chrome/HeadGenerate.tsx):
- Refactor button to status pill when idle.
- Maintain `Stop` button when running.
- Support opening the studio drawer via an event or store trigger.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run components/chrome/__tests__/HeadGenerate.test.tsx components/chrome/__tests__/TopBand.test.tsx`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/chrome/HeadGenerate.tsx components/chrome/__tests__/HeadGenerate.test.tsx components/chrome/TopBand.tsx
git commit -m "feat(chrome): unify HeadGenerate into status pill and Stop control"
```

---

### Task 5: Reader Page Assembly & Docked Export

**Files:**
- Modify: `app/books/[id]/page.tsx`
- Modify: `components/export/ExportControls.tsx`

**Interfaces:**
- Consumes: Book data, manifest, chapters, progress
- Produces: Clean layout without `#export-controls` row; `DeleteBook` placed safely in `TopBand` `MoreMenu` and `AudioStudioDrawer`; `ExportControls` docked into bottom reader area.

- [ ] **Step 1: Update app/books/[id]/page.tsx**

Remove the `#export-controls` div from its disruptive spot above the reading column. Pass `DeleteBook` into `TopBand`'s `menu` prop and into `SynthesisPanel`'s `deleteBookNode` prop. Place `ExportControls` in the bottom bar alongside `PlayerBar`.

- [ ] **Step 2: Run full unit test suite**

Run: `npx vitest run`  
Expected: All test suites PASS.

- [ ] **Step 3: Commit**

```bash
git add app/books/[id]/page.tsx components/export/ExportControls.tsx
git commit -m "feat(reader): relocate DeleteBook to overflow menu and dock ExportControls"
```

---

### Task 6: Full Verification & Browser Smoke Test

**Files:**
- None (verification only)

- [ ] **Step 1: Run complete test suite**

Run: `npx vitest run`  
Expected: 100% pass across all test files.

- [ ] **Step 2: Build project**

Run: `npm run build`  
Expected: Next.js production build succeeds with 0 type errors.

- [ ] **Step 3: Commit and report**

```bash
git status
```
Verify clean git tree on `feat/reader-audio-studio-redesign`.
