import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import sharp from 'sharp'
import { BRAND } from '@/lib/brand'

export const alt = `${BRAND.name}: read the books you own, and listen along when you like.`
export const size = { width: 1200, height: 630 }
export const contentType = 'image/jpeg'

/*
 * Text is set here, not painted into the artwork: generated images garble
 * body copy. og-art.jpg is text-free, with the left ~60% left as empty
 * paper for the type and the book on the right (it starts at x~665).
 * Read from disk at build time - this route is prerendered.
 *
 * The type is the site's own Literata, not next/og's bundled sans, and the
 * mark is the real app icon rather than a hand-drawn copy of it, which had
 * drifted from the icon. Sent as JPEG: the paper grain made the PNG 659 KB,
 * over the ~300 KB past which WhatsApp shows no preview at all.
 */
export default async function OpengraphImage() {
  const file = (path: string) => readFile(join(process.cwd(), path))
  const [art, icon, literata400, literata600] = await Promise.all([
    file('app/og-art.jpg'),
    file('public/icons/icon-512.png'),
    file('public/fonts/literata-400.ttf'),
    file('public/fonts/literata-600.ttf'),
  ])

  const png = new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: '#f4f1ea', fontFamily: 'Literata' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={dataUri('image/jpeg', art)} width={1200} height={630} alt="" style={{ position: 'absolute', top: 0, left: 0 }} />
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            width: 600,
            height: '100%',
            paddingLeft: 84,
            color: '#15130f',
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={dataUri('image/png', icon)} width={96} height={96} alt="" style={{ borderRadius: 22, marginBottom: 30 }} />
          <div style={{ fontSize: 84, fontWeight: 600, letterSpacing: -1.5, lineHeight: 1 }}>{BRAND.name}</div>
          <div style={{ fontSize: 31, fontWeight: 400, marginTop: 24, lineHeight: 1.4, color: '#4b463d', maxWidth: 480 }}>
            {BRAND.tagline}
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: 'Literata', data: literata400, weight: 400, style: 'normal' },
        { name: 'Literata', data: literata600, weight: 600, style: 'normal' },
      ],
    },
  )

  const jpeg = await sharp(Buffer.from(await png.arrayBuffer())).jpeg({ quality: 86, mozjpeg: true }).toBuffer()
  return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': contentType } })
}

function dataUri(type: string, bytes: Buffer): string {
  return `data:${type};base64,${bytes.toString('base64')}`
}
