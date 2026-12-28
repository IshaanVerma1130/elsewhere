import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { eq } from 'drizzle-orm'

const TEST_DB = process.env.DATABASE_URL_TEST

// NOTE ON ISOLATION: unlike lib/pipeline/__tests__/ingest.test.ts, this suite
// deliberately avoids a blanket `db.delete(schema.users)` in beforeEach/afterEach.
// Vitest runs test files concurrently by default, and this file shares the same
// physical Postgres test database with other integration-test files. A blanket
// delete here would race with (and intermittently break) any other DB test file
// running in parallel. Instead, every setup/assertion/cleanup below is scoped to
// the single user row this test created, per the "queries scoped by userId"
// principle applied to test hygiene as well as production code.

describe.skipIf(!TEST_DB)('key resolution', () => {
  let db: typeof import('@/lib/db').db
  let schema: typeof import('@/lib/db/schema')
  let keys: typeof import('../keys')
  let userId: string
  const originalEnvKey = process.env.GEMINI_API_KEY

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB
    process.env.ENCRYPTION_KEY = 'a'.repeat(64)
    ;({ db } = await import('@/lib/db'))
    schema = await import('@/lib/db/schema')
    keys = await import('../keys')
  })

  beforeEach(async () => {
    userId = crypto.randomUUID()
    await db.insert(schema.users).values({ id: userId, email: `${userId}@test.dev` })
    delete process.env.GEMINI_API_KEY
  })

  afterEach(async () => {
    await db.delete(schema.users).where(eq(schema.users.id, userId))
    if (originalEnvKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = originalEnvKey
  })

  it('returns null when neither a user key nor an env key exists', async () => {
    expect(await keys.resolveGeminiKey(userId)).toBeNull()
  })

  it('falls back to the environment key', async () => {
    process.env.GEMINI_API_KEY = 'env-key'
    expect(await keys.resolveGeminiKey(userId)).toBe('env-key')
  })

  it('prefers the user key over the environment key', async () => {
    process.env.GEMINI_API_KEY = 'env-key'
    await keys.setUserGeminiKey(userId, 'user-key')
    expect(await keys.resolveGeminiKey(userId)).toBe('user-key')
  })

  it('stores the key encrypted, not in plaintext', async () => {
    await keys.setUserGeminiKey(userId, 'secret-key')
    const [row] = await db
      .select()
      .from(schema.userSettings)
      .where(eq(schema.userSettings.userId, userId))
    expect(row.geminiApiKeyEncrypted).not.toContain('secret-key')
    expect(row.geminiApiKeyEncrypted).toBeTruthy()
  })

  it('reports status masked, never revealing the key', async () => {
    await keys.setUserGeminiKey(userId, 'AIzaSyExample1234')
    const status = await keys.getUserKeyStatus(userId)
    expect(status.hasKey).toBe(true)
    expect(status.masked).toBe('••••1234')
    expect(JSON.stringify(status)).not.toContain('AIzaSyExample')
  })

  it('reports no key before one is set', async () => {
    expect(await keys.getUserKeyStatus(userId)).toEqual({ hasKey: false, masked: null })
  })

  it('clears a stored key', async () => {
    await keys.setUserGeminiKey(userId, 'user-key')
    await keys.setUserGeminiKey(userId, null)
    expect(await keys.resolveGeminiKey(userId)).toBeNull()
    expect((await keys.getUserKeyStatus(userId)).hasKey).toBe(false)
  })

  it('overwrites an existing key rather than inserting a duplicate', async () => {
    await keys.setUserGeminiKey(userId, 'first')
    await keys.setUserGeminiKey(userId, 'second')
    const rows = await db
      .select()
      .from(schema.userSettings)
      .where(eq(schema.userSettings.userId, userId))
    expect(rows).toHaveLength(1)
    expect(await keys.resolveGeminiKey(userId)).toBe('second')
  })

  // Pinning intentional fail-loud behavior: if a stored ciphertext can't be
  // decrypted, resolveGeminiKey/getUserKeyStatus must reject rather than
  // silently falling back to the environment key. A silent fallback would
  // make this user's requests spend the SERVER OWNER's paid quota while the
  // user believes they are spending their own. See the comment in
  // lib/keys.ts above the decryptSecret call for the full rationale.
  describe('corrupt stored ciphertext', () => {
    // Valid base64, long enough to pass decryptSecret's length check, but not
    // an actual AES-256-GCM payload — so it fails the GCM auth-tag check
    // rather than the length check, exercising the real "corrupt ciphertext"
    // path rather than the "malformed payload" shortcut.
    const corruptCiphertext = Buffer.from(
      'not-a-real-encrypted-payload-that-is-long-enough-to-pass-the-length-check',
    ).toString('base64')

    beforeEach(async () => {
      await db
        .insert(schema.userSettings)
        .values({ userId, geminiApiKeyEncrypted: corruptCiphertext })
    })

    it('rejects rather than falling back to the environment key', async () => {
      process.env.GEMINI_API_KEY = 'env-key'
      await expect(keys.resolveGeminiKey(userId)).rejects.toThrow()

      let caught: unknown
      try {
        await keys.resolveGeminiKey(userId)
      } catch (err) {
        caught = err
      }
      const message = String((caught as Error)?.message ?? caught)
      expect(message).not.toContain('env-key')
      expect(message).not.toContain(corruptCiphertext)
      expect(message).not.toContain(process.env.ENCRYPTION_KEY as string)
    })

    it('rejects from getUserKeyStatus too, rather than reporting no key', async () => {
      await expect(keys.getUserKeyStatus(userId)).rejects.toThrow()

      let caught: unknown
      try {
        await keys.getUserKeyStatus(userId)
      } catch (err) {
        caught = err
      }
      const message = String((caught as Error)?.message ?? caught)
      expect(message).not.toContain(corruptCiphertext)
      expect(message).not.toContain(process.env.ENCRYPTION_KEY as string)
    })
  })

  it('falls back to the environment key when a settings row exists with the key column NULL', async () => {
    // A settings row can legitimately exist (e.g. for defaultVoice) with no
    // Gemini key ever set. That is a different case from "no row at all" and
    // must resolve the same way: fall back to the environment key.
    process.env.GEMINI_API_KEY = 'env-key'
    await db
      .insert(schema.userSettings)
      .values({ userId, defaultVoice: 'some-voice', geminiApiKeyEncrypted: null })

    expect(await keys.resolveGeminiKey(userId)).toBe('env-key')
    expect(await keys.getUserKeyStatus(userId)).toEqual({ hasKey: false, masked: null })
  })
})
