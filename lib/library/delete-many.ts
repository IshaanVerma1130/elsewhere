export type DeleteOutcome = { ok: true } | { ok: false; message: string }

/**
 * One after another, never in parallel: each delete also clears this
 * browser's audio store, and a dozen concurrent IndexedDB deletes would
 * fight over it. A failure is recorded and the rest go on.
 */
export async function deleteMany(
  ids: string[],
  deleteOne: (id: string) => Promise<DeleteOutcome>,
  onProgress: (done: number, total: number) => void,
): Promise<{ failed: { id: string; message: string }[] }> {
  const failed: { id: string; message: string }[] = []
  for (const [i, id] of ids.entries()) {
    let outcome: DeleteOutcome
    try {
      outcome = await deleteOne(id)
    } catch (err) {
      outcome = { ok: false, message: err instanceof Error ? err.message : 'Could not delete it' }
    }
    if (!outcome.ok) failed.push({ id, message: outcome.message })
    onProgress(i + 1, ids.length)
  }
  return { failed }
}
