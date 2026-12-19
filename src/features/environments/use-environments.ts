import { useSyncExternalStore } from 'react'
import { appDataFile, keychainTokens } from '#/lib/tauri'
import { EnvironmentStore } from './store'
import type { EnvironmentsSnapshot } from './store'

export const environmentStore = new EnvironmentStore(
  appDataFile('environments.json'),
  keychainTokens,
)

export function useEnvironments(): EnvironmentsSnapshot {
  return useSyncExternalStore(
    environmentStore.subscribe,
    environmentStore.getSnapshot,
  )
}
