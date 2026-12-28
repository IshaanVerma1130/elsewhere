import { handlers } from '@/lib/auth'

// GET only: Google's callback and the session. Sign-in and sign-out are
// server actions, which call Auth.js directly. Exporting its POST as well
// let anyone start a sign-in here and skip the sign-in form's bot check.
export const { GET } = handlers
