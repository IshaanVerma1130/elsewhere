const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]'

/** The page's two button looks, the same as the limit sheet's. */
export const PRIMARY = `press inline-flex h-11 items-center rounded-control bg-ink px-5 font-text text-[0.9375rem] font-semibold text-ground hover:opacity-90 disabled:opacity-60 ${FOCUS}`
export const SECONDARY = `press inline-flex h-11 items-center rounded-control border border-rule-strong px-5 font-text text-[0.9375rem] font-medium text-ink hover:bg-ground-sunk disabled:opacity-60 ${FOCUS}`
export const LINK = `text-ink underline decoration-rule-strong underline-offset-4 hover:decoration-ink ${FOCUS}`
