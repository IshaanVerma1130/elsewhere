/**
 * Who may see operational logs.
 *
 * The log ring is process-global and holds 500 events from EVERY user:
 * request ids, route names, book and chunk ids, error messages. `/logs`
 * asked only for *a* signed-in user, which was survivable while sign-in
 * was an allowlist of people you know. With open registration it means
 * any stranger who signs up can read other people's operational traces.
 *
 * Fails CLOSED, like sign-in does: no ADMIN_EMAILS means nobody, not
 * everybody. An operator locked out of their own log viewer notices in
 * seconds; a log viewer quietly open to the world may never be noticed.
 */
export function isAdminEmail(
  email: string | null | undefined,
  env: { ADMIN_EMAILS?: string },
): boolean {
  const admins = (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  if (admins.length === 0) return false
  return Boolean(email) && admins.includes(email!.toLowerCase())
}
