'use client'

import { useState } from 'react'
import { Tour } from '@/components/tour/Tour'
import { DefaultViewOnboarding } from '@/components/settings/DefaultViewOnboarding'

/**
 * First sign-in on the shelf: how books should open, then the library tour.
 * The tour starts the moment the question is answered. It used to wait for
 * a router.refresh to re-render the whole shelf on the server just to learn
 * the answer this component already had, which left seconds of nothing.
 */
export function LibraryWelcome({ ask, tour }: { ask: boolean; tour: boolean }) {
  const [asking, setAsking] = useState(ask)
  return (
    <>
      {asking ? <DefaultViewOnboarding onAnswered={() => setAsking(false)} /> : null}
      <Tour name="library" pending={tour && !asking} />
    </>
  )
}
