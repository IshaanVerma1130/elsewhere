import { withRoute } from '@/lib/api/with-route'
import { aiTxt } from '@/lib/site/machine-readable'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

// Per request, like the sitemap: the absolute URLs come from AUTH_URL,
// which the build does not have.
export const dynamic = 'force-dynamic'

export const GET = withRoute('ai.txt', async () =>
  new Response(aiTxt(BASE), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  }),
)
