'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/**
 * Cloud storage moved from Settings to Account. A hash never reaches the
 * server, so /settings cannot redirect it there: this does, for a tab
 * opened before the move and for the previous build's links while a deploy
 * is still swapping.
 */
export function CloudStorageLink() {
  const router = useRouter()
  useEffect(() => {
    if (window.location.hash === '#cloud-storage') router.replace('/account#cloud-storage')
  }, [router])
  return null
}
