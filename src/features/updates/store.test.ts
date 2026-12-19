import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  UpdateStore,
  readAutoCheck,
  startUpdateChecks,
  writeAutoCheck,
} from './store'
import type { UpdateDeps, UpdateHandle } from './store'

const handle = (
  version: string,
  install: UpdateHandle['install'] = () => Promise.resolve(),
): UpdateHandle => ({ version, notes: 'Fixes', date: null, install })

function setup(found: UpdateHandle | null | Error) {
  const deps: UpdateDeps = {
    check: () =>
      found instanceof Error ? Promise.reject(found) : Promise.resolve(found),
    relaunch: vi.fn(() => Promise.resolve()),
    currentVersion: () => Promise.resolve('0.1.0'),
  }
  return { store: new UpdateStore(deps), deps }
}

describe('UpdateStore.check', () => {
  it('reports an update and keeps its notes, not the installer', async () => {
    const { store } = setup(handle('0.1.1'))
    const result = await store.check({ manual: false })
    expect(result.kind).toBe('available')
    expect(store.getSnapshot()).toMatchObject({
      status: 'available',
      update: { version: '0.1.1', notes: 'Fixes' },
    })
    expect(store.getSnapshot().update).not.toHaveProperty('install')
  })

  it('stays silent when an automatic check finds nothing', async () => {
    const { store } = setup(null)
    await store.check({ manual: false })
    expect(store.getSnapshot().upToDate).toBeNull()
    expect(store.getSnapshot().status).toBe('idle')
  })

  it('says which version is current when a manual check finds nothing', async () => {
    const { store } = setup(null)
    expect(await store.check({ manual: true })).toEqual({
      kind: 'none',
      version: '0.1.0',
    })
    expect(store.getSnapshot().upToDate).toBe('0.1.0')
    store.clearUpToDate()
    expect(store.getSnapshot().upToDate).toBeNull()
  })

  it('returns an error instead of throwing, and stays usable', async () => {
    const { store } = setup(new Error('offline'))
    const result = await store.check({ manual: true })
    expect(result.kind).toBe('error')
    expect(store.getSnapshot().status).toBe('idle')
  })

  it('keeps a dismissed banner closed for automatic checks, but a manual one shows it', async () => {
    const { store } = setup(handle('0.1.1'))
    await store.check({ manual: false })
    store.dismiss()
    await store.check({ manual: false })
    expect(store.getSnapshot().dismissed).toBe(true)
    await store.check({ manual: true })
    expect(store.getSnapshot().dismissed).toBe(false)
  })
})

describe('UpdateStore.install', () => {
  it('reports progress, then is ready to restart', async () => {
    const seen: (number | null)[] = []
    const { store, deps } = setup(
      handle('0.1.1', async (onProgress) => {
        onProgress({ downloaded: 50, total: 100 })
        await Promise.resolve()
        onProgress({ downloaded: 100, total: 100 })
      }),
    )
    store.subscribe(() =>
      seen.push(store.getSnapshot().progress?.downloaded ?? null),
    )
    await store.check({ manual: false })

    expect(await store.install()).toBeNull()

    expect(seen).toContain(50)
    expect(store.getSnapshot()).toMatchObject({
      status: 'ready',
      progress: null,
    })
    expect(await store.relaunch()).toBeNull()
    expect(deps.relaunch).toHaveBeenCalledOnce()
  })

  it('goes back to "available" with the reason when the install fails', async () => {
    const { store } = setup(
      handle('0.1.1', () => Promise.reject(new Error('signature mismatch'))),
    )
    await store.check({ manual: false })

    expect(await store.install()).toContain('signature mismatch')
    expect(store.getSnapshot().status).toBe('available')
  })

  it('does nothing without a found update', async () => {
    const { store } = setup(null)
    expect(await store.install()).toBeNull()
    expect(store.getSnapshot().status).toBe('idle')
  })
})

describe('startUpdateChecks', () => {
  afterEach(() => vi.useRealTimers())

  it('checks after the delay and then on the interval, only while enabled', () => {
    vi.useFakeTimers()
    const check = vi.fn(() =>
      Promise.resolve({ kind: 'none', version: '0' } as const),
    )
    let enabled = true
    const stop = startUpdateChecks({ check }, { isEnabled: () => enabled })

    vi.advanceTimersByTime(9_999)
    expect(check).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenLastCalledWith({ manual: false })

    enabled = false
    vi.advanceTimersByTime(6 * 60 * 60 * 1000)
    expect(check).toHaveBeenCalledTimes(1)

    enabled = true
    vi.advanceTimersByTime(6 * 60 * 60 * 1000)
    expect(check).toHaveBeenCalledTimes(2)

    stop()
    vi.advanceTimersByTime(24 * 60 * 60 * 1000)
    expect(check).toHaveBeenCalledTimes(2)
  })
})

describe('auto-check preference', () => {
  it('is on until it is turned off', () => {
    const data = new Map<string, string>()
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    }
    expect(readAutoCheck(storage)).toBe(true)
    writeAutoCheck(storage, false)
    expect(readAutoCheck(storage)).toBe(false)
    writeAutoCheck(storage, true)
    expect(readAutoCheck(storage)).toBe(true)
  })
})
