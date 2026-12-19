import { useSyncExternalStore } from 'react'
import { httpSend } from '#/lib/tauri'
import { tauriSpecCache } from './cache'
import { SpecStore } from './store'
import type { SpecsSnapshot } from './store'

/** The one store of the app: specs are fetched for the active environment only. */
export const specStore = new SpecStore({
  send: httpSend,
  cache: tauriSpecCache,
})

export function useSpecs(): SpecsSnapshot {
  return useSyncExternalStore(specStore.subscribe, specStore.getSnapshot)
}
