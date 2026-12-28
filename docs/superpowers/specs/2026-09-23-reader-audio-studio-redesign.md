# Reader & Audio Studio Redesign: Design Specification

Written 23 September 2026.

This specification redesigns the eBook Reader and Audio Synthesis experience in the reader view (`/books/[id]`), addressing the severe above-the-fold overcrowding, conflicting duplicate controls, hazardous action placement, and uncategorized voice management discovered during inspection of `http://localhost:3000/books/b226ad06-fa73-4f1a-85df-c3378a62f2bf`.

---

## 1. Problem Statement & Background

### 1.1 The Above-the-Fold Identity Conflict
In the current reader implementation, over **350px of vertical viewport height** is consumed by utility and administrative chrome before the user encounters a single word of the book text:
1. `TopBand`: ~85px (main header + running series chapter band)
2. `SynthesisPanel`: ~185px (title, voiced summary, passage count, progress bar, generate action, 3-line local compute copy, and voice selector)
3. `#export-controls`: ~48px (export button paired directly with delete button)

On standard 13" laptop screens (effective viewport ~700px), less than 350px remains for reading text and the chapter contents sidebar. The reader looks and feels like a backend machine learning production console rather than an intimate, focused reading environment.

### 1.2 Redundant Affordances & Cognitive Friction
1. **Duplicate "Generate" Actions**: The sticky `TopBand` features `▶ GENERATE (23/1105)` while the `SynthesisPanel` immediately below features `Generate audio`. Having two generation buttons visible simultaneously on page load causes hesitation about scope (e.g. "Does one do the chapter and the other the book?").
2. **Duplicate Progress Bars**: `HeadChunkRow` (a hairline strip across the screen representing all chunks) sits directly above the 6px orange progress bar in `SynthesisPanel`, duplicating the exact same metric inches apart.
3. **Hazardous Proximity of Constructive & Destructive Actions**: `#export-controls` places `Export as MP3` directly opposite `Delete this book` (`DeleteBook.tsx`) on the reading canvas right above the opening chapter text.
4. **Uncategorized Flat Voice List**: All 28 Kokoro voices are displayed in a single, unstructured dropdown without groupings by dialect (American vs. British) or gender/timbre.
5. **State Loss Perception**: Audio passages in browser storage are partitioned by `(bookId, providerId, voiceId)`. Switching voices causes the rendered count to switch (e.g. from 23 passages to 0), alarming users without clear reassurance that existing audio is preserved.
6. **Persistent Explanatory Copy**: The 3-line technical compute disclaimer permanently consumes prime screen real estate even after the voice model is cached locally.

---

## 2. Core Decisions & Philosophy

| Decision | Chosen Approach | Rationale |
|---|---|---|
| **Audio Studio Presentation** | **Slide-out Drawer (`AudioStudioDrawer`)** | Decouples intensive audio configuration from the literary reading surface while keeping text visible underneath. |
| **Top-Band Action** | **Unified Studio Trigger & Status Pill** | Replaces duplicate Generate button with `11 min voiced · 2% · Studio`. Turns into live `Stop` button only while running. |
| **Narration Ribbon** | **Slim 1-line Letterpress Ribbon** | Replaces 185px admin card with a clean, single-line running head (`PREFACE · 23/1,105 voiced`) with `Generate Audio` and `Studio ▾`. |
| **Voice Grouping** | **`<optgroup>` Dialect & Gender Splits** | Categorizes Kokoro voices into American Female, American Male, British Female, British Male. Zero bundle overhead, native accessibility. |
| **State Partition Reassurance** | **Explicit Per-Voice Storage Callout** | Reassures reader that audio generated with other voices remains safe in IndexedDB. |
| **Destructive Action Placement** | **Header Overflow (`MoreMenu`) & Drawer Danger Zone** | Removes book deletion from the reading canvas completely. |
| **Export Action** | **Docked Utility Bar with Context** | Positioned near the bottom player bar with clear duration indicators (`Export voiced chapters · 11 min MP3`). |

---

## 3. Architecture & Internal Linkages

### 3.1 Preservation of Core Engine State
The synthesis engine in [`components/synthesis/SynthesisPanel.tsx`](/components/synthesis/SynthesisPanel.tsx) remains the **sole owner** of the synthesis lifecycle:
* **Web Worker / Kokoro Runner**: Stays inside `SynthesisPanel` via `synthesizeBookInBrowser` and `synthesizeBook`.
* **Wake Lock**: `useWakeLock(running)` stays active to prevent system sleep during long WebGPU inference.
* **Interrupted Run Recovery**: `interruptedRun`, `markRunStarted`, and `clearRun` remain untouched.
* **Remote Control Handle**: Registered into `useSynthesisStore((s) => s.setHandle)` so `TopBand`, `HeadGenerate`, and `AudioStudioDrawer` control the run without duplicating state.
* **Audio Storage**: Audio blobs stream directly into [`LocalAudioProvider`](/components/player/LocalAudio.tsx) (IndexedDB) and reflect live through [`useLocalTimeline`](/hooks/useLocalTimeline.ts).

### 3.2 Component Relationship Diagram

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
    HG -- reads handle & triggers start/stop/drawer --> SS
    SP -- stores audio --> LA[LocalAudioProvider / IndexedDB]
    RWH -- reads audio markers --> LA
```

---

## 4. Component Specifications

### 4.1 `AudioStudioDrawer.tsx` (New Component)
* **Location**: `components/synthesis/AudioStudioDrawer.tsx`
* **Role**: Accessible right-anchored drawer (`role="dialog"`, `aria-modal="true"`) styled after the *Paperback Read-Along* design system (dark carbon ground `#15130f`, warm bone ink `#ece7dc`, sharp 0px corners, printer's hairline border `border-l border-rule-strong`).
* **Sections**:
  1. **Header**:
     * Title: `AUDIO STUDIO · ON-DEVICE SYNTHESIS` in Archivo tracking-widest.
     * Status: `23 of 1,105 passages ready · 11 min audio (2% of book)`.
     * Close button (`×` / Escape key / backdrop click).
  2. **Voice Selection & Audition**:
     * Categorized `<select>` using `<optgroup>` (American Female, American Male, British Female, British Male).
     * Adjacent `VoiceAudition` button for immediate preview clips.
     * Informational callout: *"Audio is saved per voice in your browser cache. Switching voices preserves existing passages."*
  3. **Synthesis Controls**:
     * Primary action: `Generate Remaining Passages (1,082)` with estimated duration.
     * Secondary action: `Synthesize Current Chapter Only (Preface)`.
     * Live progress bar and stop action when running.
  4. **Hardware & Engine Telemetry**:
     * Backend: WebGPU / ONNX Runtime.
     * Model status: `Kokoro-82M (Cached, 92 MB)`.
     * Screen wake-lock: `Active`.
  5. **Storage & Danger Zone**:
     * Storage meter: Browser storage usage in MBs.
     * Collapsible danger trigger: `Clear Audio Cache` and `Delete Book`.

### 4.2 `SynthesisPanel.tsx` (Refactored)
* **Location**: `components/synthesis/SynthesisPanel.tsx`
* **Changes**:
  * Collapses the default on-page view into a slim, letterpress ribbon:
    * Section status: `PREFACE · 23 of 1,105 passages voiced (11m)`
    * Primary button: `Generate audio` (or `Stop` with loader when running)
    * Trigger: `Audio Studio & Voice ▾` button opening `AudioStudioDrawer`
  * Retains all hooks, runner bindings, and `setHandle` calls.
  * Mounts `AudioStudioDrawer` when `studioOpen` is true.

### 4.3 `VoiceSelector.tsx` (Enhanced Grouping)
* **Location**: `components/player/VoiceSelector.tsx`
* **Changes**:
  * Groups voices using `<optgroup label="...">` based on id prefixes:
    * `af_*`: American Female
    * `am_*`: American Male
    * `bf_*`: British Female
    * `bm_*`: British Male
  * For Gemini voices (where prefixes differ), groups by gender or general dialect.
  * Preserves native select behavior for mobile accessibility.

### 4.4 `TopBand.tsx` & `HeadGenerate.tsx`
* **Locations**: `components/chrome/TopBand.tsx`, `components/chrome/HeadGenerate.tsx`
* **Changes**:
  * `HeadGenerate` displays an unobtrusive status pill (`11 min voiced · 2%`) that triggers the Studio drawer when idle.
  * While actively running, displays `Generating §24/1105` and a `Stop` button.
  * `MoreMenu` gains a `Delete this book` entry on desktop and mobile, ensuring deletion remains accessible without cluttering the reading surface.

### 4.5 `app/books/[id]/page.tsx`
* **Location**: `app/books/[id]/page.tsx`
* **Changes**:
  * Removes `#export-controls` row from its disruptive placement above the reading column.
  * Moves `ExportControls` to the bottom reader utility dock.
  * Passes `DeleteBook` trigger into `TopBand`'s `MoreMenu` children.

---

## 5. Visual Styling Guidelines (Paperback Read-Along)

Adheres strictly to `DESIGN.md`:
* **Ground**: Dark carbon board `#15130f` (in dark theme) / Warm unbleached rag paper `#f4f1ea` (in light theme).
* **Ink**: Warm bone `#ece7dc` (dark mode) / Deep bone charcoal `#15130f` (light mode).
* **Typography**:
  * Book text: `Literata` serif, 68ch measure, generous leading (1.65x).
  * Chrome & Telemetry: `Archivo Narrow` compact grotesque, uppercase tracked headers.
* **Shapes**: Strict **0px sharp corners**. No rounded pills or bubbly radii.
* **Borders**: 1px solid hairline printer's leads (`#33302a` / `#4c483f` dark; `#d5cec0` / `#b4ab99` light).

---

## 6. Verification & Testing Plan

### 6.1 Automated Unit Tests
* **`SynthesisPanel.test.tsx`**: Verify mounting, handle registration, runner start/stop, and drawer toggling.
* **`AudioStudioDrawer.test.tsx`** [NEW]: Verify drawer open/close, voice change delegation, chapter vs. book generation trigger, and Danger Zone confirmation.
* **`HeadGenerate.test.tsx`**: Verify status pill rendering, run telemetry, and drawer trigger.
* **`VoiceSelector.test.tsx`**: Verify `<optgroup>` rendering and voice selection.
* **`DeleteBook.test.tsx`**: Verify two-step confirmation survives new menu placement.
* **Full test suite**: Ensure all 81 existing tests continue to pass.

### 6.2 Manual Browser Verification
* Load `http://localhost:3000/books/b226ad06-fa73-4f1a-85df-c3378a62f2bf` in Chrome.
* Confirm reading text starts comfortably high on laptop screens (~120px offset instead of ~350px).
* Open Audio Studio drawer, test voice audition, verify categorized `<optgroup>` lists.
* Trigger synthesis, observe live progress updates in both the ribbon and TopBand.
* Verify deletion flow is safely accessible via `MoreMenu` without accidental triggers.
