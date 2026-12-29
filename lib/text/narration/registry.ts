import type { DomainProfile } from './types'
import { tradingDomain } from './domains'

export const DOMAINS: readonly DomainProfile[] = [tradingDomain]

export function domainById(id: string): DomainProfile | undefined {
  return DOMAINS.find((d) => d.id === id)
}
