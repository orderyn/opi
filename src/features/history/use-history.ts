import { useSyncExternalStore } from 'react'
import { appDataFile } from '#/lib/tauri'
import { HistoryStore } from './store'
import type { HistoryEntry } from './store'

export const historyStore = new HistoryStore(appDataFile('history.json'))

export function useHistory(): HistoryEntry[] {
  return useSyncExternalStore(historyStore.subscribe, historyStore.getSnapshot)
}
