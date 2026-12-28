/**
 * One row of the account menu: an icon and what it does, full width.
 *
 * A plain module rather than an export of ProfileMenu: that file is a client
 * module, and a server component importing a string from it receives a
 * client reference, not the string.
 */
export const MENU_ROW =
  'flex min-h-10 w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left font-text text-[0.9375rem] text-ink transition-colors duration-150 hover:bg-ground-sunk active:bg-ground-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'
