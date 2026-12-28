# Design Specification: Enterprise-Grade Landing Page Redesign

**Date:** 2026-10-05  
**Topic:** Landing Page Redesign & Interactive Showcase  
**Target:** `app/page.tsx` & `components/landing/*`  
**Status:** Validated Design (Awaiting Final User Spec Review)

---

## 1. Executive Summary & Goals

### 1.1 Objective
Transform the landing page of the **EPUB-to-Audiobook** application into a corporate-grade, visually striking, and conversion-focused product showcase. The design combines **editorial literary craft** (Penguin Classics / Tschichold composition rules) with **Apple-style product storytelling** (hardware-accelerated motion, interactive audio soundboards, and live on-device demonstrations).

### 1.2 Key Metrics & Success Criteria
1. **Interactive Product Experience:** Visitors experience the core product value (word-by-word read-along, voice quality, and theme flexibility) within 5 seconds without needing to sign up or download models.
2. **Dual-Audience Conversion:** Effectively speaks to both **book lovers** (distraction-free typography, chapter preservation, portability) and **tech/privacy enthusiasts** (Kokoro 82M neural engine, 100% on-device WebGPU, zero cloud audio upload, zero API cost).
3. **Enterprise SEO:** Complete JSON-LD schema markup (`SoftwareApplication`, `FAQPage`), comprehensive OpenGraph social previews, semantic HTML5, and keyword optimization targeting high-intent queries (*"turn EPUB to audiobook"*, *"read-along synced text to speech"*, *"free offline audiobook generator"*).
4. **Performance & Self-Hosted Resilience:** 60fps animations via GPU transforms, zero heavy 3D runtimes, full `prefers-reduced-motion` compliance, and 100% self-hosted assets with zero CDN dependencies (ensuring flawless operation on Raspberry Pi and Vercel deployments alike).

---

## 2. Visual Identity & Design Tokens

The landing page strictly adheres to the established design system tokens in `app/globals.css`:

### 2.1 The Four Grounds (Color Schemes)
- **Paper (Default):** Warm, natural lit-room ground (`--ground: #f4f1ea`, `--ink: #15130f`, `--rule: #d5cec0`).
- **Newsprint:** Neutral grey non-glare ground (`--ground: #e4e3df`, `--ink: #1b1b19`, `--rule: #cdccc6`).
- **Warm:** Amber sepia tone for evening reading (`--ground: #f1e5cb`, `--ink: #1f1710`, `--rule: #dfd3b9`).
- **Ink (Dark):** Hand-tuned OLED/dark ground (`--ground: #15130f`, `--ink: #ece7dc`, `--rule: #33302a`).

### 2.2 Semantic Series Palettes
- `--series-reading`: `#1b4b8f` (light) / `#6ea3e8` (dark) — Active book, read-along accent halo.
- `--series-ready`: `#2e6b4f` (light) / `#64b98c` (dark) — Voiced and ready for listening.
- `--series-finished`: `#5b3a8f` (light) / `#b49ce8` (dark) — Completed reading state.

### 2.3 Typography Hierarchy
- **Literata:** Screen-reading serif for book titles, specimens, and quotes.
- **Archivo:** Grotesque and condensed sans-serif for UI labels, badges, technical callouts, and headline bands.

---

## 3. Information Architecture & Page Sections

```
┌────────────────────────────────────────────────────────┐
│ 1. Navigation (LandingNav)                             │
├────────────────────────────────────────────────────────┤
│ 2. Hero & Live Specimen + Ground Switcher (LandingHero)│
├────────────────────────────────────────────────────────┤
│ 3. Dual Infinite Marquee (LandingMarquee)              │
│    - Tier 1: Penguin-Style Book Shelf Ticker           │
│    - Tier 2: Enterprise Capability Badges              │
├────────────────────────────────────────────────────────┤
│ 4. Interactive Feature Motion Capsules (FeatureTour)   │
│    - EPUB Ingestion | WebGPU Engine | Read-Along | MP3 │
├────────────────────────────────────────────────────────┤
│ 5. Interactive 28-Voice Soundboard (VoiceMatrix)       │
├────────────────────────────────────────────────────────┤
│ 6. Live Synchronized Proof Section (#hear-it)          │
│    - Embedded SampleReader & Global Floating Player    │
├────────────────────────────────────────────────────────┤
│ 7. Tech Specs & Privacy Matrix (TechSpecs)             │
│    - On-Device vs. Cloud Subscriptions Comparison      │
├────────────────────────────────────────────────────────┤
│ 8. Accessible Accordion FAQ (LandingFaq)               │
├────────────────────────────────────────────────────────┤
│ 9. High-Converting Bottom CTA & Legal Footer           │
└────────────────────────────────────────────────────────┘
```

### 3.1 Section 1: Navigation (`LandingNav`)
- **Left:** Book monogram / wordmark *"Audiobook"*.
- **Center:** Quick anchors (*"Capabilities"*, *"Voices"*, *"Demo"*, *"FAQ"*).
- **Right:** Live theme badge + Primary CTA button (*"Start with your book"* linking to `/signin` or `/library`).

### 3.2 Section 2: Hero & Live Specimen (`LandingHero` + `LandingGroundSwitcher`)
- **Headline (H1):** *"Turn EPUBs into Living Audiobooks. Read along, word for word."*
- **Sub-headline:** *"Bring any DRM-free EPUB. Narrated directly in your browser using local neural speech. No monthly subscriptions, no per-book cost, and your books never leave your device."*
- **Primary Actions:**
  - *"Start with your book"* (Primary button with subtle hover elevation).
  - *"Listen to the specimen"* (Secondary outlined button that smooth-scrolls to the live player).
- **Interactive Live Specimen Widget:**
  - Displays a real synchronized reading snippet with an animated word-by-word tracking underline and halo.
  - **Inline Ground Switcher:** Direct radio buttons for **Paper**, **Newsprint**, **Warm**, and **Ink**, allowing visitors to test the palette in real-time.
  - Hardware Badge: *"Kokoro 82M Neural Engine · 100% On-Device WebGPU"*.

### 3.3 Section 3: Dual Continuous Marquee (`LandingMarquee`)
- **Hardware-Accelerated CSS Ticker:** 60fps continuous horizontal scrolling marquee with pause-on-hover.
- **Tier 1 (Penguin Shelf Marquee):** Realistic book cards displaying genuine classics with authentic metadata:
  - *Crime and Punishment* (Fyodor Dostoevsky) · 18h 42m · Ready
  - *The New Trading for a Living* (Dr. Alexander Elder) · 11h 23m · 86 Chapters
  - *Getting Started in Technical Analysis* (Jack Schwager) · 6h 15m · Ready
  - *How to Day Trade for a Living* (Andrew Aziz) · 7h 50m · Ready
  - *Pride and Prejudice* (Jane Austen) · 11h 08m · Ready
  - *Frankenstein* (Mary Shelley) · 8h 30m · Ready
- **Tier 2 (Feature Badge Marquee):** Counter-scrolling ticker with highlighted capabilities:
  - *"Zero Cloud Audio Upload"* · *"100% Client-Side WebGPU"* · *"Apple Music Floating Transport"* · *"ID3v2 Chapter M4B/MP3 Export"* · *"Sentence & Word Synced Timings"* · *"Pitch-Preserving Speed (0.75×–2.5×)"* · *"Sleep Timer with Chapter Snap"*.

### 3.4 Section 4: Interactive Feature Motion Capsules (`LandingFeatureTour`)
A 4-step tabbed interactive product walkthrough with animated micro-demonstrations:
1. **Drag & Drop Ingestion:** Simulated dropzone parsing EPUB metadata, chapter table-of-contents, and book cover typography.
2. **WebGPU Neural Engine:** Animated visualizer depicting local chunk generation (Kokoro 82M running in browser workers with WebGPU acceleration).
3. **Read-Along Synchronized Halo:** Real-time text demonstration showing sentence lighting, active margin line (`bg-reading`), and spoken-word underline.
4. **Universal MP3 Chapter Export:** Visual showcase of the single exportable MP3 file carrying embedded ID3v2 chapter marks compatible with Apple Books, Android, and car audio systems.

### 3.5 Section 5: Interactive 28-Voice Soundboard Matrix (`LandingVoiceMatrix`)
- Uses the 28 pre-packaged Kokoro voice files residing on disk under `public/voices/kokoro/*.mp3`.
- Categorized into clear filter tabs: **All**, **American Female**, **American Male**, **British Female**, **British Male**.
- Each card shows: Voice name (e.g. *Heart*, *Adam*, *Bella*, *Lewis*, *Sky*), locale badge, character description, and an interactive **Play/Stop** button with an animated audio bar waveform.

### 3.6 Section 6: Live Product Proof (`LandingDemo` / `#hear-it`)
- Embedded `SampleReader` featuring Hans Christian Andersen’s *The Real Princess* and *The Emperor's New Clothes*.
- When the visitor clicks *"Play the first tale"*, the audio starts, the reading canvas follows the narrative, and the Apple Music-inspired floating transport bar slides into view at the bottom of the viewport.

### 3.7 Section 7: Technology & Privacy Architecture (`LandingTechSpecs`)
A side-by-side corporate trust matrix contrasting this on-device architecture with legacy cloud services:
| Feature | On-Device Audiobook | Cloud Speech Services (Audible, ElevenLabs) |
| :--- | :--- | :--- |
| **Recurring Cost** | **$0.00 Forever** | $15–$30/mo or character metering |
| **Privacy & Security** | **100% on-device (Zero text sent)** | Transmitted to third-party servers |
| **File Portability** | **Standard MP3 with ID3v2 chapters** | Proprietary DRM locks |
| **Read-Along Precision**| **Word & sentence synchronized** | Audio separated from text |
| **Hardware** | **Runs on your GPU/CPU & Raspberry Pi** | Tied to cloud availability |

### 3.8 Section 8: Accessible Accordion FAQ (`LandingFaq`)
Keyboard-navigable expandable accordion answering key visitor questions:
- *What is an EPUB, and where do I get them?*
- *Will my Kindle or Amazon books work? (DRM explanation)*
- *Which browsers and devices support on-device generation? (Chrome/Edge with WebGPU)*
- *Where is my library and audio stored? (Text on server, audio on local disk)*
- *Can I listen offline on my phone? (Yes, via MP3 export)*
- *Why is it free? (No cloud API fees; compute happens on your own device)*

### 3.9 Section 9: Conversion Footer & Legal Links
- High-contrast closing call to action: *"Ready to listen to the books you already own?"*
- Persistent links to Terms of Service, Privacy Policy, DMCA Copyright, and GitHub/Source.

---

## 4. Technical Architecture & File Plan

### 4.1 Component Directory Structure
```
components/landing/
├── LandingNav.tsx               # Header with branding & navigation
├── LandingHero.tsx              # Overhauled hero with specimen & ground switcher
├── LandingGroundSwitcher.tsx    # Interactive theme switcher widget
├── LandingMarquee.tsx           # Dual continuous horizontal ticker
├── LandingFeatureTour.tsx       # 4-tab interactive motion capsules
├── LandingVoiceMatrix.tsx       # 28-voice interactive soundboard
├── LandingDemo.tsx              # Live sample reader wrapper
├── LandingTechSpecs.tsx         # Enterprise privacy & comparison table
├── LandingFaq.tsx               # Keyboard-accessible accordion FAQ
├── LandingFooterCta.tsx         # Bottom conversion CTA band
└── LandingStructuredData.tsx    # JSON-LD Schema (SoftwareApplication + FAQPage)
```

### 4.2 Page Composition (`app/page.tsx`)
```tsx
export default async function Home() {
  if ((await auth())?.user) redirect('/library')
  const sample = await loadSample()

  return (
    <>
      <LandingStructuredData />
      <LandingNav hasSample={sample !== null} />
      <main style={{ paddingBottom: 'var(--player-bar-height, 0px)' }}>
        <LandingHero hasSample={sample !== null} />
        <LandingMarquee />
        <LandingFeatureTour />
        <LandingVoiceMatrix />
        {sample ? <LandingDemo sample={sample} /> : null}
        <LandingTechSpecs />
        <LandingFaq />
        <LandingFooterCta />
      </main>
    </>
  )
}
```

### 4.3 SEO & Schema Markup Specification
1. **Metadata (`app/layout.tsx` / `app/page.tsx`):**
   - Title: `Audiobook · Turn EPUBs into Synced Read-Along Audiobooks`
   - Description: `Convert any DRM-free EPUB into a narrated audiobook directly in your browser. Powered by on-device Kokoro neural speech with WebGPU. Free, private, and zero subscription.`
   - Keywords: `epub to audiobook, text to speech, ai voice reader, kokoro tts, read along, webgpu audiobook, open source audiobook converter`
   - OpenGraph: `type: "website"`, images with 1200×630 dimensions.
2. **JSON-LD Schema (`LandingStructuredData.tsx`):**
   - `@type: "SoftwareApplication"`: Operating systems, browser requirements, features, application category.
   - `@type: "FAQPage"`: Comprehensive questions & answers matching on-page copy for Google rich search results.

---

## 5. Performance, Accessibility & Reliability

1. **Accessibility (WCAG 2.1 AA):**
   - All interactive controls have clear `aria-label`, `aria-expanded`, and keyboard focus rings (`focus-visible:outline-[var(--focus)]`).
   - Accordion FAQ implemented with standard `<details>`/`<summary>` or ARIA-compliant button + region.
   - `prefers-reduced-motion` media queries disable continuous marquee animations for users who prefer static layouts.
2. **Bundle & Performance:**
   - Pure React 19 + Tailwind CSS 4 native animations.
   - Zero heavy external animation dependencies.
   - Audio files in the voice matrix are streamed on-demand only when a user clicks audition.
3. **Deployment Safety:**
   - Preserves all existing functionality on Raspberry Pi and Vercel.
   - Fully tested with Next.js dynamic routing and build verification (`npm run verify`).

---

## 6. Verification & Testing Plan

1. **Automated Unit & Integration Tests:**
   - Update `app/__tests__/landing-page.test.tsx` to assert rendering of all new sections (Hero, Marquee, Feature Tour, Voice Matrix, Tech Specs, FAQ).
   - Test accessibility attributes and ARIA roles across interactive components.
   - Test JSON-LD schema output format and validity.
2. **Build & Typecheck:**
   - Run `npm run typecheck` (`tsc --noEmit -p .`).
   - Run `npm run build:verify`.
3. **Browser Testing:**
   - Verify layout and interactions in Chrome on `http://localhost:3000/`.
   - Test voice playback across desktop and mobile responsive viewports.
   - Test light, dark, warm, and newsprint theme switches.
