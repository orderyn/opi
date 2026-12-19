import { cn } from '#/lib/utils'
import type { ServiceSpecState, ServiceStatus } from './store'
import { formatTime } from './format'

const DOT: Record<ServiceStatus, string> = {
  loading: 'bg-muted-foreground/40 animate-pulse',
  live: 'bg-success',
  offline: 'bg-warning',
  'no-spec': 'bg-muted-foreground/40',
  error: 'bg-destructive',
}

const LABEL: Record<ServiceStatus, string> = {
  loading: 'Loading',
  live: 'Live',
  offline: 'Offline',
  'no-spec': 'No spec',
  error: 'Error',
}

/** The text shown on hover and under the service name when something is not fine. */
export function describeState(state: ServiceSpecState): string {
  const stale =
    state.spec && state.lastSeenAt !== null
      ? `Showing the cached spec, stale since ${formatTime(state.lastSeenAt)}`
      : null
  switch (state.status) {
    case 'live':
      return 'Live'
    case 'loading':
      return state.spec ? 'Loading (showing the cached spec)' : 'Loading'
    case 'no-spec':
      return 'No spec: the service answered 404 on its spec path'
    case 'offline':
      return [`Offline: ${state.message ?? 'no answer'}`, stale]
        .filter(Boolean)
        .join('. ')
    case 'error':
      return [`Error: ${state.message ?? 'unknown'}`, stale]
        .filter(Boolean)
        .join('. ')
  }
}

export function StatusDot({ state }: { state: ServiceSpecState }) {
  return (
    <span
      role="img"
      aria-label={LABEL[state.status]}
      title={describeState(state)}
      className={cn(
        'inline-block size-2.5 shrink-0 rounded-full',
        DOT[state.status],
      )}
    />
  )
}
