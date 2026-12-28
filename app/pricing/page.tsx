import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { getTranslations } from 'next-intl/server'
import { unstable_rethrow as rethrow } from 'next/navigation'
import { auth } from '@/lib/auth'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { subscriptions } from '@/lib/db/schema'
import { entitlementsFor, type Plan } from '@/lib/billing/entitlements'
import { billingConfigured, paddlePublicConfig } from '@/lib/billing/config'
import { visitorCountry } from '@/lib/billing/visitor-country'
import { activePromotion } from '@/lib/billing/promotions'
import { getLogger } from '@/lib/log'
import { PageShell } from '@/components/site/PageShell'
import { PricingPlans, type Billing } from '@/components/pricing/PricingPlans'
import { localeAlternates } from '@/lib/site/alternates'

// Reads the session, so it cannot be prerendered.
export const dynamic = 'force-dynamic'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('pricing')
  return {
    title: t('meta.title'),
    description: t('meta.description'),
    alternates: await localeAlternates('/pricing'),
  }
}

/**
 * The public pricing page. It must open for anyone, so a session store or
 * database that is down costs only the personalised parts: the visitor is
 * treated as signed out, or as free, and the page still renders.
 */
async function viewer(): Promise<{ signedIn: boolean; plan?: Plan; hasSubscription?: boolean; user?: { id: string; email?: string | null } }> {
  try {
    const user = (await auth())?.user
    const userId = user?.id
    if (!userId) return { signedIn: false }
    const who = { id: userId, email: user?.email }
    try {
      const [row] = await db.select({ id: subscriptions.userId }).from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1)
      return { signedIn: true, plan: (await entitlementsFor(userId)).plan, hasSubscription: Boolean(row), user: who }
    } catch (err) {
      rethrow(err)
      logFailure('pricing.plan.failed', err)
      return { signedIn: true, plan: 'free', user: who }
    }
  } catch (err) {
    rethrow(err)
    logFailure('pricing.auth.failed', err)
    return { signedIn: false }
  }
}

function logFailure(event: string, err: unknown) {
  getLogger().log({
    level: 'warn',
    event,
    err: err instanceof Error ? { name: err.name, message: err.message } : { name: 'Error', message: String(err) },
  })
}

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { signedIn, plan, hasSubscription, user } = await viewer()
  const config = paddlePublicConfig()
  const { checkout, code } = await searchParams
  // Paddle codes are 1-32 letters and digits. A ?code= that is not one (markup, a long string,
  // a repeated parameter, which joins to something with a comma) can match nothing: it is a
  // dead code, not a reason to ask Paddle or to fall back to the site promotion.
  const asked = (Array.isArray(code) ? code.join(',') : code)?.trim() || undefined
  const malformed = Boolean(config) && asked !== undefined && !/^[A-Za-z0-9]{1,32}$/.test(asked)
  const { promotion, invalidCode } = malformed ? { promotion: null, invalidCode: true } : await activePromotion({ code: asked })
  const billing: Billing | undefined = config
    ? {
        config,
        country: visitorCountry(await headers()),
        user,
        autoCheckout: checkout === 'monthly' || checkout === 'yearly' ? checkout : undefined,
      }
    : undefined
  return (
    <PageShell>
      <main className="lp-wrap pg-bottom">
        <div className="pg-hero">
          <PricingPlans as="h1" signedIn={signedIn} configured={billingConfigured()} plan={plan} billing={billing} promotion={promotion} invalidCode={invalidCode} canManageBilling={hasSubscription} />
        </div>
      </main>
    </PageShell>
  )
}
