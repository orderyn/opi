import { useSyncExternalStore } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'
import { UpdateStore } from './store'
import type { UpdateSnapshot } from './store'

export const updateStore = new UpdateStore({
  currentVersion: getVersion,
  relaunch,
  check: async () => {
    const update = await check()
    if (!update) return null
    return {
      version: update.version,
      notes: update.body ?? null,
      date: update.date ?? null,
      install: async (onProgress) => {
        let downloaded = 0
        let total: number | null = null
        await update.downloadAndInstall((event) => {
          if (event.event === 'Started')
            total = event.data.contentLength ?? null
          if (event.event === 'Progress') downloaded += event.data.chunkLength
          onProgress({ downloaded, total })
        })
      },
    }
  },
})

export function useUpdates(): UpdateSnapshot {
  return useSyncExternalStore(updateStore.subscribe, updateStore.getSnapshot)
}
