import { redirect } from 'next/navigation'
import { requireUserIdOrRedirect } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export default async function Home() {
  await requireUserIdOrRedirect()
  redirect('/library')
}
