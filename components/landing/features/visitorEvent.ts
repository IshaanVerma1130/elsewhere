// Whether an event is real input from the visitor, not the loop's scripted
// .click()/focus(). Isolated so a test can stub the trust bit, which jsdom
// never sets.
export function isTrusted(e: Event): boolean {
  return e.isTrusted
}
