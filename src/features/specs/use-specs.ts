import { useSyncExternalStore } from 'react'
import { httpSend } from '#/lib/tauri'
import { tauriSpecCache } from './cache'
import { SpecStore } from './store'
import type { SpecsSnapshot } from './store'
import { storedSyncPreferences } from './sync-preferences'

/** The one store of the app: specs are fetched for the active environment only. */
export const specStore = new SpecStore({
  send: httpSend,
  cache: tauriSpecCache,
  syncPreferences: storedSyncPreferences(localStorage),
})

export function useSpecs(): SpecsSnapshot {
  return useSyncExternalStore(specStore.subscribe, specStore.getSnapshot)
}
