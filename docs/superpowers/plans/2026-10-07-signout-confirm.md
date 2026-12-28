# Sign-out confirmation + labelled button — Plan

**Goal:** Signing out asks first, and the header button says "Sign out" instead of being a bare icon. Branch `feat/signout-confirm`.

## Facts

- `components/chrome/SignOutButton.tsx` is a **server** component: a `<form>` whose server action calls `signOut({ redirectTo: '/signin' })`. It has three shapes: icon-only 32px in the running head (`data-tip`), `labelled` on settings, `row` in the phone "more" menu.
- It must keep working as a form post: the file's own comment says that is deliberate (works pre-hydration, no JS).

## Design

- Split: `SignOutButton` stays the server shell and owns the action; a new client `SignOutConfirm.tsx` receives `action` as a prop and renders the trigger plus a native `<dialog>` (`showModal()` gives focus trap, Esc and focus restore for free).
- Confirm button is `type="submit"` on the form, so confirming still posts the server action. Cancel closes the dialog.
- Copy: title "Sign out of Audiobook?"; body "Audio kept on this device stays here." (**verify** local IndexedDB audio is retained across sign-out and keyed by `userId` before shipping this sentence). Buttons: "Sign out" / "Cancel".
- Generation-aware (after global-generation lands): if a run is active, body becomes "A book is still generating. Signing out stops it; what's done so far is kept." Read it from the run store.
- Head variant: pill with icon + "Sign out" at `sm` and up; icon-only below `sm` (the phone already has the labelled row in the More menu). Drop `data-tip` when a label is shown. **Check the band stays one row at 360px, 768px, 1280px.**
- Without JS the trigger can't open the dialog. Accept this: progressive-enhancement fallback is the existing plain form (render the original form inside `<noscript>`).

## Tasks

1. `SignOutConfirm.tsx` (client) + wire `SignOutButton` to pass `action`, `variant`.
2. Labelled head variant and responsive check.
3. Generation-aware copy (gated on global-generation).

## Tests (two, no more)

- Cancel does not call the action; confirm does. This is the decision the component makes.
- `app/__tests__/auth-coverage.test.ts` still passes (no route changes expected).

Run: the component test and `npm run typecheck`. No `build:verify` needed unless a page changes.
