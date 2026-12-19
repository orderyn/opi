export interface SyncPreferences {
  /** The ids of the services of an environment whose automatic sync is switched off. */
  getOff: (environmentId: string) => string[]
  setOff: (environmentId: string, serviceIds: string[]) => void
}

const KEY = 'opi.sync.off'

type Stored = Record<string, string[] | undefined>

function read(storage: Pick<Storage, 'getItem'>): Stored {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? '{}')
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Stored)
      : {}
  } catch {
    return {}
  }
}

/** Kept in the browser storage of the window, per environment, so it survives a restart. */
export function storedSyncPreferences(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
): SyncPreferences {
  return {
    getOff(environmentId) {
      const ids = read(storage)[environmentId]
      return Array.isArray(ids)
        ? ids.filter((id): id is string => typeof id === 'string')
        : []
    },
    setOff(environmentId, serviceIds) {
      const all = read(storage)
      if (serviceIds.length === 0) delete all[environmentId]
      else all[environmentId] = serviceIds
      try {
        storage.setItem(KEY, JSON.stringify(all))
      } catch {
        // storage full or blocked: the switch then only lasts until Opi is closed
      }
    },
  }
}

export const noSyncPreferences: SyncPreferences = {
  getOff: () => [],
  setOff: () => undefined,
}
