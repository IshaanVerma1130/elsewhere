'use client'

import type { ReactNode } from 'react'
import { useFormStatus } from 'react-dom'
import { Loader2 } from 'lucide-react'

/**
 * A form's submit button that says it has been pressed.
 *
 * "Continue with Google" used to sit unchanged for the second or two the
 * redirect takes, which reads as a click that did nothing - and invites
 * the second click that starts it again.
 */
export function PendingButton({
  children,
  pendingLabel,
  className,
}: {
  children: ReactNode
  pendingLabel: string
  className: string
}) {
  const { pending } = useFormStatus()
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={className}>
      {pending ? (
        <span className="m-fade inline-flex items-center justify-center gap-2">
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          {pendingLabel}
        </span>
      ) : (
        children
      )}
    </button>
  )
}
