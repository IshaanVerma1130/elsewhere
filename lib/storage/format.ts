/**
 * Shared by every surface that prints a byte count: the Studio's device
 * storage line (AudioStudioDrawer.tsx), the cloud StorageBand and, in a
 * later task, Settings' Cloud storage section. One rounding rule, stated
 * once, rather than three call sites drifting on how many decimals a GB
 * gets.
 *
 * Renders in whole MB/GB only, never a percentage: a quota (browser-wide
 * origin storage, or the account's 1GB cloud allotment) is itself an
 * estimate, and a percentage of an estimate implies a precision neither
 * number has.
 */
export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) {
    // One decimal place, but not a trailing ".0" - a quota is often a round
    // number of GB (browsers tend to report it as a fraction of disk size),
    // and printing "60.0 GB" would look like false precision on a figure
    // that is already an estimate.
    const rounded = Math.round(gb * 10) / 10
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} GB`
  }
  const mb = bytes / 1024 ** 2
  if (mb >= 1) return `${Math.round(mb)} MB`
  return `${Math.round(bytes / 1024)} KB`
}
