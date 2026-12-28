import { bookplateCloth, monogram } from '@/lib/account/monogram'
import { CLOTHS, FOIL, ON_DEEP } from '@/lib/cloth/swatches'

/**
 * An account's avatar, drawn as an ex-libris plate: its initials in
 * Literata inside a thin foil rule, on the deep tone of a book cloth the
 * account's id picks. Drawn in code, never an image, and a Google profile
 * photo is ignored on purpose - the plate matches the shelf, which is made
 * of the same cloths.
 *
 * Decorative: whoever uses it names the account beside it (or on the
 * button that holds it), so it hides from assistive tech.
 */
export function Bookplate({
  userId,
  name,
  email,
  size,
}: {
  userId: string
  name: string | null
  email: string
  size: 32 | 44
}) {
  const initials = monogram(name, email)
  // Two letters have to fit inside the rule: 13px at 32, 17px at 44.
  const fontSize = initials.length > 1 ? (size === 32 ? 13 : 17) : size === 32 ? 16 : 22
  // Two letters must not touch the rule. Wide capitals (M, W) overrun it at
  // these sizes, and the face is not measurable on the server, so the width
  // is estimated: only a pair estimated wider than the room inside the rule
  // is squeezed to fit; anything narrower keeps its natural spacing.
  const room = size - 12
  const estimate = [...initials].reduce((w, c) => w + (/[MW]/.test(c) ? 0.95 : 0.72), 0) * fontSize
  const squeeze = initials.length > 1 && estimate > room
  return (
    <svg
      aria-hidden
      focusable="false"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="block shrink-0"
    >
      <rect width={size} height={size} fill={CLOTHS[bookplateCloth(userId)].deep} />
      {/* 1px rule inset 3px: the stroke is centred on the line, so its
          outer edge sits 3px in and it covers 3px to 4px. */}
      <rect x={3.5} y={3.5} width={size - 7} height={size - 7} fill="none" stroke={FOIL} strokeWidth={1} />
      <text
        x="50%"
        // Cap height is about 0.7 of the size, so half of it below centre
        // sets the capitals' middle on the plate's.
        y={size / 2 + fontSize * 0.35}
        textAnchor="middle"
        fill={ON_DEEP}
        fontSize={fontSize}
        fontWeight={600}
        textLength={squeeze ? room : undefined}
        lengthAdjust={squeeze ? 'spacingAndGlyphs' : undefined}
        style={{ fontFamily: 'var(--font-text)' }}
      >
        {initials}
      </text>
    </svg>
  )
}
