import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startPolling } from './poller'
import type { Visibility } from './poller'

function fakeVisibility(initial = true) {
  let visible = initial
  const listeners = new Set<() => void>()
  const visibility: Visibility = {
    isVisible: () => visible,
    subscribe(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
  return {
    visibility,
    set(value: boolean) {
      visible = value
      listeners.forEach((cb) => cb())
    },
    listenerCount: () => listeners.size,
  }
}

describe('startPolling', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('refreshes immediately and then every interval', () => {
    const refresh = vi.fn()
    const { visibility } = fakeVisibility()

    startPolling(refresh, 5_000, visibility)
    expect(refresh).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(15_000)
    expect(refresh).toHaveBeenCalledTimes(4)
  })

  it('pauses while hidden and refreshes once when shown again', () => {
    const refresh = vi.fn()
    const { visibility, set } = fakeVisibility()
    startPolling(refresh, 5_000, visibility)
    refresh.mockClear()

    set(false)
    vi.advanceTimersByTime(60_000)
    expect(refresh).not.toHaveBeenCalled()

    set(true)
    expect(refresh).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5_000)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('can skip the first refresh when the caller has just fetched', () => {
    const refresh = vi.fn()
    const { visibility } = fakeVisibility()

    startPolling(refresh, 5_000, visibility, false)
    expect(refresh).not.toHaveBeenCalled()

    vi.advanceTimersByTime(5_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('does nothing at start when the window is already hidden', () => {
    const refresh = vi.fn()
    const { visibility } = fakeVisibility(false)

    startPolling(refresh, 5_000, visibility)
    vi.advanceTimersByTime(30_000)

    expect(refresh).not.toHaveBeenCalled()
  })

  it('stops for good and unsubscribes', () => {
    const refresh = vi.fn()
    const { visibility, listenerCount } = fakeVisibility()
    const stop = startPolling(refresh, 5_000, visibility)
    refresh.mockClear()

    stop()
    vi.advanceTimersByTime(30_000)

    expect(refresh).not.toHaveBeenCalled()
    expect(listenerCount()).toBe(0)
  })
})
