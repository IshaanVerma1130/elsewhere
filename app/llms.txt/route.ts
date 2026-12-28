import { withRoute } from '@/lib/api/with-route'
import { llmsTxt } from '@/lib/site/machine-readable'

const BASE = process.env.AUTH_URL ?? 'http://localhost:3000'

// Per request, like the sitemap: the absolute URLs come from AUTH_URL,
// which the build does not have.
export const dynamic = 'force-dynamic'

export const GET = withRoute('llms.txt', async () =>
  new Response(llmsTxt(BASE), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  }),
)
