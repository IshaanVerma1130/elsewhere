import { describe, it, expect } from 'vitest'
import { encryptSecret, decryptSecret, maskSecret } from '../crypto'

const KEY = 'a'.repeat(64) // 32 bytes hex

describe('crypto', () => {
  it('round-trips a secret', () => {
    const secret = 'AIzaSyExampleKey1234'
    expect(decryptSecret(encryptSecret(secret, KEY), KEY)).toBe(secret)
  })

  it('produces a different ciphertext each time', () => {
    expect(encryptSecret('same', KEY)).not.toBe(encryptSecret('same', KEY))
  })

  it('rejects a tampered payload', () => {
    const payload = encryptSecret('secret', KEY)
    const bytes = Buffer.from(payload, 'base64')
    bytes[bytes.length - 1] ^= 0xff
    expect(() => decryptSecret(bytes.toString('base64'), KEY)).toThrow()
  })

  it('rejects a key of the wrong length', () => {
    expect(() => encryptSecret('secret', 'abcd')).toThrow(/ENCRYPTION_KEY/)
  })

  it('round-trips an empty secret', () => {
    expect(decryptSecret(encryptSecret('', KEY), KEY)).toBe('')
  })

  it('rejects a truncated payload', () => {
    const short = Buffer.alloc(27).toString('base64')
    expect(() => decryptSecret(short, KEY)).toThrow(/malformed/i)
  })

  it('masks all but the last four characters', () => {
    expect(maskSecret('AIzaSyExampleKey1234')).toBe('••••1234')
  })

  it('masks a short secret entirely', () => {
    expect(maskSecret('abc')).toBe('••••')
  })
})
