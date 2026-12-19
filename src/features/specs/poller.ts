export interface Visibility {
  isVisible: () => boolean
  /** Calls back whenever the window is shown or hidden; returns the unsubscribe function. */
  subscribe: (callback: () => void) => () => void
}

export const documentVisibility: Visibility = {
  isVisible: () => document.visibilityState === 'visible',
  subscribe(callback) {
    document.addEventListener('visibilitychange', callback)
    return () => document.removeEventListener('visibilitychange', callback)
  },
}

/**
 * Calls `refresh` now (unless `refreshNow` is false) and then every `intervalMs`. Pauses while the window is hidden or
 * minimised, and refreshes once straight away when it is shown again. Returns a stop function.
 */
export function startPolling(
  refresh: () => void,
  intervalMs: number,
  visibility: Visibility = documentVisibility,
  refreshNow = true,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined

  const schedule = () => {
    stopTimer()
    timer = setInterval(refresh, intervalMs)
  }
  const run = () => {
    refresh()
    schedule()
  }
  const stopTimer = () => {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }
  const onVisibilityChange = () => {
    if (visibility.isVisible()) run()
    else stopTimer()
  }

  if (visibility.isVisible()) {
    if (refreshNow) run()
    else schedule()
  }
  const unsubscribe = visibility.subscribe(onVisibilityChange)

  return () => {
    stopTimer()
    unsubscribe()
  }
}
