/**
 * Lowercase hex SHA-256 of the bytes, or null where crypto.subtle is
 * unavailable.
 *
 * `crypto.subtle` exists only in secure contexts (https, or localhost), so
 * a page served over plain http on a LAN address has none. Null there means
 * "send no hash", which the server reads as "skip the duplicate check" - a
 * missing safeguard, never a failed upload.
 */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  try {
    const digest = await subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}
