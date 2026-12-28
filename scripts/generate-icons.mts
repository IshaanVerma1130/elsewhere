import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

// Literata 600 glyph 'E' path:
const GLYPH_E = "M54 0L54 62L103 70Q122 73 128 82.5Q134 92 134 121L134 585Q134 611 127.5 620Q121 629 101 632L54 639L54 701L555 701L590 525L517 509Q504 546 492 569.5Q480 593 464.5 606.5Q449 620 426.5 625Q404 630 371 630L274 630L274 393L343 393Q372 393 386.5 398Q401 403 408 419Q415 435 423 470L481 476L481 246L423 237Q417 272 410 289.5Q403 307 388 312.5Q373 318 343 318L274 318L274 71L394 71Q428 71 450.5 77Q473 83 488 97Q503 111 513.5 137Q524 163 534 201L609 201L584 0Z"

/**
 * Creates curved, supple, organic cloth ribbon paths that drape OVER the 'E',
 * weaving between its edges with generous, relaxed physical slack and gravity.
 */
export function renderBrandIconSvg({
  maskable = false,
  theme = 'paper',
}: {
  maskable?: boolean
  theme?: 'paper' | 'oxblood'
} = {}): string {
  const bg = theme === 'paper' ? '#f4f1ea' : '#6e1f26'
  const ink = theme === 'paper' ? '#15130f' : '#f7f3ea'
  const ribbon = theme === 'paper' ? '#6e1f26' : '#d9b867'
  const foil = '#d9b867'

  const scale = maskable ? 0.80 : 1.0
  const translate = maskable ? 51 : 0

  // Generous, organic draped ribbon with wide, fluid body (width ~78 font units):
  // 1. TOP: Smoothly folds over the top arm around X: 360-440, rounding softly at the crest (Y: 735).
  // 2. UPPER COUNTER: Curves inward between the edges, dipping into the open space between the arms.
  // 3. MIDDLE CREST: Sweeps outward over the middle arm (X: 375-455), draping across the crossbar.
  // 4. LOWER COUNTER: Sways naturally into the lower counter space (X: 340-420).
  // 5. BASE CREST: Drapes over the bottom arm (X: 385-465) and cascades below the baseline.
  // 6. TAIL: Sweeps with relaxed slack towards X: 350-430, ending with a swallowtail cut angled to the curve.

  const RIBBON_DRAPED_PATH = `
    M 360 730
    C 360 746, 440 746, 440 730
    C 440 660, 395 580, 385 500
    C 375 420, 435 380, 445 345
    C 455 310, 395 240, 390 170
    C 385 100, 440 60, 450 25
    C 460 -15, 430 -80, 405 -142
    L 362 -92
    L 318 -142
    C 342 -80, 372 -15, 362 25
    C 352 60, 305 100, 310 170
    C 315 240, 375 310, 365 345
    C 355 380, 295 420, 305 500
    C 315 580, 360 660, 360 730
    Z
  `

  const RIBBON_RIGHT_GOLD_EDGE = `
    M 440 730
    C 440 660, 395 580, 385 500
    C 375 420, 435 380, 445 345
    C 455 310, 395 240, 390 170
    C 385 100, 440 60, 450 25
    C 460 -15, 430 -80, 405 -142
    L 362 -92
    L 318 -142
  `

  const RIBBON_LEFT_GOLD_EDGE = `
    M 360 730
    C 360 660, 315 580, 305 500
    C 295 420, 355 380, 365 345
    C 375 310, 315 240, 310 170
    C 305 100, 352 60, 362 25
    C 372 -15, 342 -80, 318 -142
  `

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <!-- Deep organic cloth shadow cast onto the letter and paper -->
    <filter id="cloth-soft-shadow" x="-50%" y="-40%" width="200%" height="180%">
      <feDropShadow dx="-4.5" dy="6.5" stdDeviation="6.5" flood-color="#000000" flood-opacity="0.34" />
    </filter>

    <!-- Letter depth shadow onto paper ground -->
    <filter id="letter-depth" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="2.5" stdDeviation="3" flood-color="#000000" flood-opacity="0.20" />
    </filter>

    <!-- Rich multi-tone silk luster that models the rounded 3D folds of the cloth -->
    <linearGradient id="silk-luster" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#8a252f" />
      <stop offset="18%" stop-color="#a0323d" />
      <stop offset="35%" stop-color="#6e1f26" />
      <stop offset="52%" stop-color="#8a252f" />
      <stop offset="70%" stop-color="#5a181e" />
      <stop offset="85%" stop-color="#7a222a" />
      <stop offset="100%" stop-color="#4e141a" />
    </linearGradient>

    <!-- Specular sheen highlighting the rounded apex of each slack wave -->
    <linearGradient id="silk-highlight-wave" x1="15%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.22" />
      <stop offset="15%" stop-color="#ffffff" stop-opacity="0.0" />
      <stop offset="42%" stop-color="#ffffff" stop-opacity="0.18" />
      <stop offset="55%" stop-color="#000000" stop-opacity="0.15" />
      <stop offset="78%" stop-color="#ffffff" stop-opacity="0.16" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0.24" />
    </linearGradient>

    <!-- Foil hairline gradient -->
    <linearGradient id="foil-shine" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f5e1a2" />
      <stop offset="50%" stop-color="#d9b867" />
      <stop offset="100%" stop-color="#b69036" />
    </linearGradient>

    <!-- Paper warmth -->
    <radialGradient id="paper-warmth" cx="50%" cy="46%" r="68%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.4" />
      <stop offset="75%" stop-color="#f4f1ea" stop-opacity="0.0" />
      <stop offset="100%" stop-color="#dfd9cb" stop-opacity="0.3" />
    </radialGradient>
  </defs>

  ${
    maskable
      ? `<rect width="512" height="512" fill="${bg}" />`
      : `<!-- Paper ground surface -->
  <rect width="512" height="512" rx="112" fill="${bg}" />
  <rect width="512" height="512" rx="112" fill="url(#paper-warmth)" />

  <!-- Deluxe bookbinder gold foil double frame -->
  <rect x="28" y="28" width="456" height="456" rx="88" fill="none" stroke="url(#foil-shine)" stroke-width="2.4" stroke-opacity="0.6" />
  <rect x="37" y="37" width="438" height="438" rx="79" fill="none" stroke="url(#foil-shine)" stroke-width="0.9" stroke-opacity="0.4" />

  <!-- Four corner bookplate diamond studs -->
  <g fill="url(#foil-shine)" opacity="0.65">
    <polygon points="46,46 50,42 54,46 50,50" />
    <polygon points="466,46 470,42 474,46 470,50" />
    <polygon points="46,466 50,462 54,466 50,470" />
    <polygon points="466,466 470,462 474,466 470,470" />
  </g>`
  }

  <g transform="translate(${translate}, ${translate}) scale(${scale})">
    <!-- Font coordinate group: transforms (x, y) where Y goes UP into canvas coords -->
    <g transform="translate(125, 400) scale(0.42, -0.42)">

      <!-- LAYER 1: The Literata Monogram 'E' in deep ink, resting on the paper page -->
      <g filter="url(#letter-depth)">
        <path d="${GLYPH_E}" fill="${ink}" />
      </g>

      <!-- LAYER 2: Supple, slack silk ribbon draping gracefully OVER the 'E', weaving between the edges -->
      <g filter="url(#cloth-soft-shadow)">
        <!-- Silk Ribbon Base with rich luster tones -->
        <path d="${RIBBON_DRAPED_PATH}" fill="url(#silk-luster)" />

        <!-- Delicate Gold Foil trim along both organic flowing edges and swallowtail fork -->
        <path d="${RIBBON_RIGHT_GOLD_EDGE}" fill="none" stroke="url(#foil-shine)" stroke-width="2.6" stroke-opacity="0.8" />
        <path d="${RIBBON_LEFT_GOLD_EDGE}" fill="none" stroke="url(#foil-shine)" stroke-width="2.2" stroke-opacity="0.65" />

        <!-- Soft specular sheen following the slack folds -->
        <path d="${RIBBON_DRAPED_PATH}" fill="url(#silk-highlight-wave)" />
      </g>

    </g>
  </g>
</svg>`
}

async function run() {
  const svg = renderBrandIconSvg({ theme: 'paper' })
  fs.writeFileSync('app/icon.svg', svg)

  await sharp(Buffer.from(svg))
    .resize(512, 512)
    .png({ quality: 100 })
    .toFile('public/icons/icon-512.png')

  await sharp(Buffer.from(svg))
    .resize(192, 192)
    .png({ quality: 100 })
    .toFile('public/icons/icon-192.png')

  await sharp(Buffer.from(svg))
    .resize(180, 180)
    .png({ quality: 100 })
    .toFile('app/apple-icon.png')

  const maskableSvg = renderBrandIconSvg({ maskable: true, theme: 'paper' })
  await sharp(Buffer.from(maskableSvg))
    .resize(512, 512)
    .png({ quality: 100 })
    .toFile('public/icons/icon-maskable-512.png')

  console.log('✓ Rendered organic cloth draped icon successfully!')
}

run().catch(console.error)
