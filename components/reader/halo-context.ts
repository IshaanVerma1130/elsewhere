import { createContext, useContext } from 'react'

/**
 * Whether the page dims the passages around the narrated one.
 *
 * The reader's chunk index is the saved place whenever nothing is playing,
 * so it cannot say whether narration is going on: dimming off it left a
 * block of the page grey on a book nobody was listening to. The page that
 * knows whether audio is playing provides this; a bare ReaderPane (the
 * landing demos, tests) has no player and keeps the halo it always had.
 */
const HaloContext = createContext(true)

export const HaloProvider = HaloContext.Provider

export function useHalo(): boolean {
  return useContext(HaloContext)
}
