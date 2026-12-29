function num(name: string): number | null {
  const parsed = Number(process.env[name]?.trim() || NaN)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/**
 * What audio kept on the server may take. Read on every call, so a test can
 * set one without reloading the module. An empty value counts as unset.
 */
export function limits() {
  return {
    /** Per account; null means as much as the disk has room for. */
    cloudAudioBytes: num('LIMIT_CLOUD_AUDIO_BYTES'),
    /** Free disk the server never fills. 2 GiB unless set. */
    diskFloorBytes: num('LIMIT_DISK_FLOOR_BYTES') ?? 2_147_483_648,
  }
}
