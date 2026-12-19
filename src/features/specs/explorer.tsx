import { useMemo, useState } from 'react'
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  RefreshCwOff,
  Search,
} from 'lucide-react'
import { Input } from '#/components/ui/input'
import { cn } from '#/lib/utils'
import type { Environment } from '#/features/environments/model'
import { MethodBadge } from './method-badge'
import { StatusDot, describeState } from './status-dot'
import type { OperationMark, SpecsSnapshot } from './store'
import { buildTree } from './tree'

export interface Selection {
  serviceId: string
  operationKey: string
}

interface ExplorerProps {
  environment: Environment
  snapshot: SpecsSnapshot
  selected: Selection | null
  onSelect: (selection: Selection) => void
  /** Saved requests under their operation, keyed `serviceId|METHOD /path`. */
  savedByOperation?: Record<string, SavedChild[] | undefined>
  onOpenSaved?: (path: string) => void
  /** Switches the automatic sync of one service; without it the explorer shows no switch. */
  onToggleSync?: (serviceId: string, on: boolean) => void
}

export interface SavedChild {
  path: string
  name: string
}

const MARK_CLASS: Record<OperationMark, string> = {
  new: 'bg-success-soft text-success',
  changed: 'bg-warning-soft text-warning',
}

/** service → tag (springdoc: one per controller) → operation, with a search box over all services. */
export function Explorer({
  environment,
  snapshot,
  selected,
  onSelect,
  savedByOperation,
  onOpenSaved,
  onToggleSync,
}: ExplorerProps) {
  const [query, setQuery] = useState('')
  const [collapsedServices, setCollapsedServices] = useState<Set<string>>(
    new Set(),
  )
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set())
  const searching = query.trim() !== ''

  const tree = useMemo(
    () => buildTree(environment, snapshot, query),
    [environment, snapshot, query],
  )

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (!next.delete(id)) next.add(id)
    return next
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative px-3">
        <Search className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-sidebar-muted" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search path, summary, operationId"
          aria-label="Search operations"
          className="border-sidebar-border bg-sidebar-accent pl-8 text-sidebar-foreground placeholder:text-sidebar-muted"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {searching && tree.length === 0 && (
          <p className="px-2 py-4 text-sm text-sidebar-muted">
            No operation matches “{query.trim()}”.
          </p>
        )}

        {tree.map(({ service, state, tags, shown, total }) => {
          const open = searching || !collapsedServices.has(service.id)
          return (
            <section key={service.id} className="mb-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedServices((s) => toggle(s, service.id))
                  }
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-sidebar-accent"
                  aria-expanded={open}
                >
                  {open ? (
                    <ChevronDown className="size-4" />
                  ) : (
                    <ChevronRight className="size-4" />
                  )}
                  <StatusDot state={state} />
                  <span className="flex-1 truncate text-sm font-medium">
                    {service.name}
                  </span>
                  <span className="text-xs text-sidebar-muted tabular-nums">
                    {searching ? `${shown}/${total}` : total}
                  </span>
                </button>
                {onToggleSync && (
                  <button
                    type="button"
                    onClick={() => onToggleSync(service.id, !state.autoSync)}
                    aria-pressed={state.autoSync}
                    aria-label={`Auto-sync of ${service.name}`}
                    title={
                      state.autoSync
                        ? 'Auto-sync is on. Click to turn it off for this service.'
                        : 'Auto-sync is off. Click to turn it on again.'
                    }
                    className={cn(
                      'shrink-0 rounded-lg p-1.5 hover:bg-sidebar-accent',
                      state.autoSync
                        ? 'text-sidebar-muted hover:text-sidebar-foreground'
                        : 'text-warning',
                    )}
                  >
                    {state.autoSync ? (
                      <RefreshCw className="size-3.5" />
                    ) : (
                      <RefreshCwOff className="size-3.5" />
                    )}
                  </button>
                )}
              </div>

              {open && state.status !== 'live' && (
                <p className="px-9 pb-1 text-xs text-sidebar-muted">
                  {describeState(state)}
                </p>
              )}
              {open && !state.autoSync && state.status === 'live' && (
                <p className="px-9 pb-1 text-xs text-sidebar-muted">
                  Auto-sync is off
                </p>
              )}
              {open && state.status === 'live' && total === 0 && (
                <p className="px-9 pb-1 text-xs text-sidebar-muted">
                  No operations
                </p>
              )}

              {open &&
                tags.map((tag) => {
                  const tagId = `${service.id}:${tag.name}`
                  const tagOpen =
                    searching || tag.marked || expandedTags.has(tagId)
                  return (
                    <div key={tag.name} className="ml-4">
                      <button
                        type="button"
                        onClick={() => setExpandedTags((s) => toggle(s, tagId))}
                        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-sm hover:bg-sidebar-accent"
                        aria-expanded={tagOpen}
                      >
                        {tagOpen ? (
                          <ChevronDown className="size-3.5" />
                        ) : (
                          <ChevronRight className="size-3.5" />
                        )}
                        <span className="flex-1 truncate text-sidebar-muted">
                          {tag.name}
                        </span>
                        {tag.marked && (
                          <span className="size-1.5 rounded-full bg-warning" />
                        )}
                        <span className="text-xs text-sidebar-muted tabular-nums">
                          {tag.operations.length}
                        </span>
                      </button>

                      {tagOpen &&
                        tag.operations.map(({ operation, mark }) => {
                          const isSelected =
                            selected?.serviceId === service.id &&
                            selected.operationKey === operation.key
                          return (
                            <div key={operation.key}>
                              <button
                                type="button"
                                onClick={() =>
                                  onSelect({
                                    serviceId: service.id,
                                    operationKey: operation.key,
                                  })
                                }
                                aria-current={isSelected}
                                title={[operation.key, operation.summary]
                                  .filter(Boolean)
                                  .join('\n')}
                                className={cn(
                                  'ml-3 flex w-[calc(100%-0.75rem)] items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-sidebar-accent',
                                  isSelected &&
                                    'bg-sidebar-accent text-sidebar-accent-foreground',
                                  operation.deprecated && 'opacity-60',
                                )}
                              >
                                <MethodBadge method={operation.method} />
                                <span className="min-w-0 flex-1">
                                  <span
                                    className={cn(
                                      'block truncate font-mono text-xs',
                                      operation.deprecated && 'line-through',
                                    )}
                                  >
                                    {operation.path}
                                  </span>
                                  {(operation.summary ??
                                    operation.operationId) && (
                                    <span className="block truncate text-xs text-sidebar-muted">
                                      {operation.summary ??
                                        operation.operationId}
                                    </span>
                                  )}
                                </span>
                                {mark && (
                                  <span
                                    className={cn(
                                      'rounded-md px-1.5 py-0.5 text-[10px] font-medium',
                                      MARK_CLASS[mark],
                                    )}
                                  >
                                    {mark}
                                  </span>
                                )}
                              </button>
                              {savedByOperation?.[
                                `${service.id}|${operation.key}`
                              ]?.map((child) => (
                                <button
                                  key={child.path}
                                  type="button"
                                  onClick={() => onOpenSaved?.(child.path)}
                                  className="ml-8 flex w-[calc(100%-2rem)] items-center gap-1.5 rounded-lg px-2 py-0.5 text-left text-xs text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground"
                                >
                                  <Bookmark className="size-3 shrink-0" />
                                  <span className="truncate">{child.name}</span>
                                </button>
                              ))}
                            </div>
                          )
                        })}
                    </div>
                  )
                })}
            </section>
          )
        })}
      </div>
    </div>
  )
}
