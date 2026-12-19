import { useSyncExternalStore } from 'react'
import { httpSend } from '#/lib/tauri'
import { RequestStore } from './store'
import type { RequestEntry } from './store'

export const requestStore = new RequestStore(httpSend)

export function useRequestEntry(key: string): RequestEntry | undefined {
  const snapshot = useSyncExternalStore(
    requestStore.subscribe,
    requestStore.getSnapshot,
  )
  return snapshot[key]
}
