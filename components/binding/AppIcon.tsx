import Image from 'next/image'

/**
 * The app icon itself - the same tile the browser tab, the home screen and
 * the install sheet show (public/icons) - for the places a site usually puts
 * its icon beside its name. BrandMark is the drawn emblem for inline use
 * inside text; at 20-30px it reads as a stray letter, so it is not used here.
 *
 * Decorative by default: the name beside it is the label. Pass `label` where
 * the icon stands alone.
 */
export function AppIcon({
  size,
  label,
  className = '',
}: {
  size: number
  label?: string
  className?: string
}) {
  return (
    <Image
      src="/icons/icon-192.png"
      alt={label ?? ''}
      width={size}
      height={size}
      className={`shrink-0 select-none rounded-[22%] ${className}`}
    />
  )
}
