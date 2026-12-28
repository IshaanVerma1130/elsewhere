import { describe, it, expect } from 'vitest'
import { isAdminEmail } from '../admin'

describe('who may read the logs', () => {
  it('lets nobody in when ADMIN_EMAILS is unset', () => {
    // The ring holds 500 events from every user. Unset must mean nobody,
    // never everybody - the same way sign-in fails closed.
    expect(isAdminEmail('someone@example.com', {})).toBe(false)
    expect(isAdminEmail('someone@example.com', { ADMIN_EMAILS: '' })).toBe(false)
  })

  it('admits only a listed operator, whatever the casing', () => {
    const env = { ADMIN_EMAILS: ' Op@Example.com , other@example.com ' }
    expect(isAdminEmail('op@example.com', env)).toBe(true)
    expect(isAdminEmail('stranger@example.com', env)).toBe(false)
    expect(isAdminEmail(null, env)).toBe(false)
  })
})
