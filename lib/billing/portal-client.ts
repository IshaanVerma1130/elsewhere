/**
 * Opens Paddle's customer portal (payment method, cancel, invoices), or
 * straight to its card or cancel form, in a NEW TAB. The portal session is
 * minted per request on the server from the signed-in account's own
 * subscription; there is no URL to cache.
 *
 * Why a new tab: Paddle's portal has no return URL (a portal session takes
 * a customer and subscriptions, nothing else), so a member who cancels
 * there is left on Paddle's page with no way back to us. In a tab of its
 * own, our page is still open behind it, and `useRefreshOnPortalReturn`
 * refreshes it when they switch back.
 *
 * The tab is opened before the request, while the click still counts as
 * the person's (a window opened after an await is blocked by Safari and
 * others), and pointed at Paddle once the link arrives. If the browser
 * refuses the tab, this tab goes to Paddle as it always did.
 *
 * Throws when there is nothing to open (no subscription answers 404) or the
 * server could not mint a session, so each caller shows its own "try again".
 * Resolves only once the navigation was started.
 */
let opened = false

/** True once, after a portal was opened: the page should look again when the member returns. */
export function takePortalOpened(): boolean {
  const was = opened
  opened = false
  return was
}

export async function openBillingPortal(action: 'overview' | 'update_payment_method' | 'cancel' = 'overview'): Promise<void> {
  const tab = window.open('about:blank', '_blank')
  // Paddle's page must not be able to reach back into this one.
  if (tab) tab.opener = null
  try {
    const res = await fetch('/api/billing/portal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })
    const { url } = (await res.json()) as { url?: string }
    if (!res.ok || !url) throw new Error('no portal url')
    if (tab) {
      opened = true
      tab.location.href = url
    } else {
      window.location.assign(url)
    }
  } catch (err) {
    tab?.close()
    throw err
  }
}
