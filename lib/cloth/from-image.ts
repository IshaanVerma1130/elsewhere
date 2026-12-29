import sharp from 'sharp'
import { clothFromPixels } from './pick'
import type { ClothId } from './swatches'

/**
 * The cloth for a cover image's bytes. Null when the image cannot be read -
 * the book then takes its title's cloth, which is a binding, not an error.
 */
export async function clothFromImage(bytes: Uint8Array): Promise<ClothId | null> {
  try {
    const { data } = await sharp(bytes)
      .resize(24, 36, { fit: 'cover' })
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true })
    return clothFromPixels(data)
  } catch {
    return null
  }
}
