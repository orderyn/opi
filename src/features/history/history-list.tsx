import { Trash2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { MethodBadge } from '#/features/specs/method-badge'
import { statusTone } from '#/features/request/response'
import { cn } from '#/lib/utils'
import { historyStore, useHistory } from './use-history'
import type { HistoryEntry } from './store'

const TONE = {
  success: 'bg-success-soft text-success',
  info: 'bg-info-soft text-info',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-destructive/15 text-destructive',
}

function pathOf(url: string): string {
  try {
    const u = new URL(url)
    return u.pathname + u.search
  } catch {
    return url
  }
}

function when(at: number): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })} ${time}`
}

/** The last requests, newest first; a click opens the request again with the same values. */
export function HistoryList({
  environmentId,
  serviceName,
  onOpen,
}: {
  environmentId: string
  serviceName: (id: string) => string
  onOpen: (entry: HistoryEntry) => void
}) {
  const entries = useHistory().filter((e) => e.environment === environmentId)

  if (entries.length === 0) {
    return (
      <p className="px-4 py-4 text-sm text-sidebar-muted">
        Requests you send show up here.
      </p>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {entries.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => onOpen(entry)}
            title={`${entry.method} ${entry.url}`}
            className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left hover:bg-sidebar-accent"
          >
            <span className="flex items-center gap-2">
              <MethodBadge method={entry.method} />
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                {pathOf(entry.url)}
              </span>
              <span
                className={cn(
                  'rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
                  entry.status === null
                    ? TONE.danger
                    : TONE[statusTone(entry.status)],
                )}
              >
                {entry.status ?? 'failed'}
              </span>
            </span>
            <span className="flex gap-2 text-[11px] text-sidebar-muted">
              <span>{when(entry.at)}</span>
              <span className="truncate">{serviceName(entry.serviceId)}</span>
              {entry.durationMs !== null && (
                <span className="ml-auto tabular-nums">
                  {entry.durationMs} ms
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
      <div className="px-3 pt-1">
        <Button
          variant="ghost"
          size="sm"
          className="text-sidebar-muted"
          onClick={() => historyStore.clear(environmentId)}
        >
          <Trash2 /> Clear history
        </Button>
      </div>
    </div>
  )
}
