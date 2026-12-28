import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { userSettings } from '@/lib/db/schema'
import { encryptSecret, decryptSecret, maskSecret } from '@/lib/crypto'

async function storedKey(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ encrypted: userSettings.geminiApiKeyEncrypted })
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1)
  if (!row?.encrypted) return null
  // Deliberately uncaught: if a stored ciphertext can't be decrypted (corrupt
  // data, or ENCRYPTION_KEY rotated/mismatched since it was written), do NOT
  // swallow the error and fall back to process.env.GEMINI_API_KEY. On a
  // deployment whose cost model is "each user brings their own key," a silent
  // fallback would make this user's requests spend the SERVER OWNER's paid
  // quota while the user believes they are spending their own — the worst
  // failure mode available. Throwing loudly, so the caller sees an error
  // instead of an unexplained charge, is the safe choice. Callers must not
  // add a catch-and-fall-back here.
  return decryptSecret(row.encrypted)
}

export async function resolveGeminiKey(userId: string): Promise<string | null> {
  return (await storedKey(userId)) ?? process.env.GEMINI_API_KEY ?? null
}

export async function setUserGeminiKey(
  userId: string,
  key: string | null,
): Promise<void> {
  const encrypted = key ? encryptSecret(key) : null
  await db
    .insert(userSettings)
    .values({ userId, geminiApiKeyEncrypted: encrypted })
    .onConflictDoUpdate({
      target: userSettings.userId,
      set: { geminiApiKeyEncrypted: encrypted },
    })
}

export async function getUserKeyStatus(
  userId: string,
): Promise<{ hasKey: boolean; masked: string | null }> {
  const key = await storedKey(userId)
  return key ? { hasKey: true, masked: maskSecret(key) } : { hasKey: false, masked: null }
}
