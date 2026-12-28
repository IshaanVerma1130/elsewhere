'use client'

import { useEffect, useRef, useState } from 'react'
import { ClothBinding } from '@/components/binding/ClothBinding'
import type { ClothId } from '@/lib/cloth/swatches'

/** A book's own cover; its cloth binding if the picture will not load. */
export function CoverImage({
  imageId,
  title,
  author,
  cloth,
  compact = false,
  lazy = true,
  src,
}: {
  imageId: string | null | undefined
  title: string
  author: string | null
  cloth: ClothId
  compact?: boolean
  lazy?: boolean
  /** Where the picture is; today's `/api/images/<imageId>` unless given. */
  src?: string
}) {
  const [broken, setBroken] = useState(false)
  const img = useRef<HTMLImageElement | null>(null)
  // A server-rendered <img> can fail before React attaches onError, and then
  // the browser's broken-image glyph stays on the shelf. Look once on mount.
  useEffect(() => {
    const el = img.current
    if (el && el.complete && el.naturalWidth === 0) setBroken(true)
  }, [imageId])
  if ((!imageId && !src) || broken) return <ClothBinding title={title} author={author} cloth={cloth} compact={compact} />
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={img}
      src={src ?? `/api/images/${imageId}`}
      alt=""
      loading={lazy ? 'lazy' : undefined}
      decoding="async"
      onError={() => setBroken(true)}
      className="h-full w-full object-cover"
    />
  )
}
