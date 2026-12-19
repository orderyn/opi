import { invoke } from '@tauri-apps/api/core'

/** The last good spec of one service, kept on disk so Opi starts with something when the services are down. */
export interface CachedSpec {
  /** When this spec was last seen live (ms since epoch). */
  fetchedAt: number
  body: string
}

export interface SpecCache {
  get: (envId: string, serviceId: string) => Promise<CachedSpec | null>
  set: (envId: string, serviceId: string, entry: CachedSpec) => Promise<void>
}

/** Backed by the Rust `spec_cache_*` commands. Failures are swallowed: a cache must never break Opi. */
export const tauriSpecCache: SpecCache = {
  async get(envId, serviceId) {
    try {
      const text = await invoke<string | null>('spec_cache_get', {
        envId,
        serviceId,
      })
      return text ? (JSON.parse(text) as CachedSpec) : null
    } catch {
      return null
    }
  },
  async set(envId, serviceId, entry) {
    try {
      await invoke('spec_cache_set', {
        envId,
        serviceId,
        content: JSON.stringify(entry),
      })
    } catch {
      // not inside Tauri, or the disk is full: the live spec is still in memory
    }
  },
}
