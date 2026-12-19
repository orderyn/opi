import { useSyncExternalStore } from 'react'
import { tauriWorkspace } from '#/lib/tauri'
import { SavedStore } from './store'
import type { SavedSnapshot } from './store'

export const savedStore = new SavedStore(tauriWorkspace)

export function useSaved(): SavedSnapshot {
  return useSyncExternalStore(savedStore.subscribe, savedStore.getSnapshot)
}
