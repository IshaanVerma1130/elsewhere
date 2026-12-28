import { signOut } from '@/lib/auth'
import { SignOutConfirm } from './SignOutConfirm'

/**
 * The way out.
 *
 * Still a form posting to a server action rather than a click handler:
 * `signOut` clears a database session and sets a cookie, both of which are
 * the server's to do. The action is defined here, on the server, and handed
 * to SignOutConfirm, which asks before submitting it (and ends a live
 * generation first). Without script the plain submit remains.
 *
 * Three shapes, one component, all saying "Sign out" in words: a pill in the
 * running head, a button on the settings page, and a full-width row in the
 * account menu.
 */
export function SignOutButton({
  labelled = false,
  row = false,
}: {
  labelled?: boolean
  /** A full-width row in the account menu. */
  row?: boolean
}) {
  async function action() {
    'use server'
    // The home page is the public front door, not the auth wall: a
    // signed-out user lands where any first-time visitor does.
    await signOut({ redirectTo: '/' })
  }

  return <SignOutConfirm action={action} variant={row ? 'row' : labelled ? 'labelled' : 'head'} />
}
