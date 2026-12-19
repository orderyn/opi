import { useState } from 'react'
import { Bookmark, Copy, Link2, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { MethodBadge } from '#/features/specs/method-badge'
import type { ParsedOperation } from '#/lib/openapi/types'
import { cn } from '#/lib/utils'
import { ConfirmDialog, NameDialog, RelinkDialog } from './dialogs'
import { matchSaved } from './match'
import { requestStore } from '#/features/request/use-request-store'
import { savedStore } from './use-saved'
import type { SavedItem } from './store'

export type SavedStatus = 'matched' | 'orphaned' | 'unknown' | 'unreadable'

/** `unknown` = the spec of the request's service is not loaded, so nothing can be said yet. */
export function statusOf(
  item: SavedItem,
  operationsByService: Record<string, ParsedOperation[] | undefined>,
): SavedStatus {
  if (!item.saved) return 'unreadable'
  const operations = operationsByService[item.saved.service]
  if (!operations) return 'unknown'
  return matchSaved(item.saved, operations).kind === 'matched'
    ? 'matched'
    : 'orphaned'
}

function fail(action: string, error: unknown) {
  toast.error(`Could not ${action}: ${String(error)}`)
}

type Dialog = { kind: 'rename' | 'delete' | 'relink'; path: string } | null

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className="rounded-md p-1 text-sidebar-muted hover:bg-sidebar-border hover:text-sidebar-foreground"
    >
      {children}
    </button>
  )
}

/** Every saved request of the workspace, grouped by service, with its actions. */
export function SavedList({
  items,
  operationsByService,
  serviceName,
  activePath,
  onOpen,
}: {
  items: SavedItem[]
  operationsByService: Record<string, ParsedOperation[] | undefined>
  serviceName: (id: string) => string
  activePath: string | undefined
  onOpen: (path: string) => void
}) {
  const [dialog, setDialog] = useState<Dialog>(null)
  const target = dialog ? savedStore.find(dialog.path) : undefined

  const groups = new Map<string, SavedItem[]>()
  for (const item of items) {
    const group = item.saved?.service ?? 'unreadable'
    groups.set(group, [...(groups.get(group) ?? []), item])
  }

  async function run(action: string, work: () => Promise<unknown>) {
    try {
      await work()
    } catch (error) {
      fail(action, error)
    }
  }

  if (items.length === 0) {
    return (
      <p className="px-4 py-4 text-sm text-sidebar-muted">
        No saved requests yet. Send a request, then press Save in the editor.
      </p>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {[...groups].map(([group, list]) => (
        <section key={group} className="mb-2">
          <h3 className="px-2 py-1 text-xs font-semibold text-sidebar-muted uppercase">
            {group === 'unreadable' ? 'Unreadable files' : serviceName(group)}
          </h3>
          {list.map((item) => {
            const status = statusOf(item, operationsByService)
            return (
              <div
                key={item.path}
                role="button"
                tabIndex={0}
                onClick={() => onOpen(item.path)}
                onKeyDown={(e) => e.key === 'Enter' && onOpen(item.path)}
                aria-current={item.path === activePath}
                className={cn(
                  'group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-sidebar-accent',
                  item.path === activePath && 'bg-sidebar-accent',
                )}
              >
                <Bookmark
                  className={cn(
                    'size-4 shrink-0',
                    status === 'orphaned' || status === 'unreadable'
                      ? 'text-destructive'
                      : 'text-sidebar-muted',
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">
                    {item.saved?.name ?? item.path.split('/').pop()}
                  </span>
                  {item.saved ? (
                    <span className="flex items-center gap-1.5">
                      <MethodBadge method={item.saved.operation.method} />
                      <span className="truncate font-mono text-[11px] text-sidebar-muted">
                        {item.saved.operation.path}
                      </span>
                    </span>
                  ) : (
                    <span className="block truncate text-xs text-destructive">
                      {item.error}
                    </span>
                  )}
                </span>
                {status === 'orphaned' && (
                  <span className="rounded-md bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                    orphaned
                  </span>
                )}
                <span className="hidden items-center group-focus-within:flex group-hover:flex">
                  {item.saved && status === 'orphaned' && (
                    <IconButton
                      label="Re-link to operation…"
                      onClick={() =>
                        setDialog({ kind: 'relink', path: item.path })
                      }
                    >
                      <Link2 className="size-3.5" />
                    </IconButton>
                  )}
                  {item.saved && (
                    <IconButton
                      label="Rename"
                      onClick={() =>
                        setDialog({ kind: 'rename', path: item.path })
                      }
                    >
                      <Pencil className="size-3.5" />
                    </IconButton>
                  )}
                  {item.saved && (
                    <IconButton
                      label="Duplicate"
                      onClick={() =>
                        void run('duplicate', () =>
                          savedStore.duplicate(item.path),
                        )
                      }
                    >
                      <Copy className="size-3.5" />
                    </IconButton>
                  )}
                  <IconButton
                    label="Delete"
                    onClick={() =>
                      setDialog({ kind: 'delete', path: item.path })
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </span>
              </div>
            )
          })}
        </section>
      ))}

      {dialog?.kind === 'rename' && target?.saved && (
        <NameDialog
          open
          title="Rename saved request"
          initial={target.saved.name}
          confirmLabel="Rename"
          onCancel={() => setDialog(null)}
          onConfirm={(name) => {
            setDialog(null)
            void run('rename', async () => {
              const next = await savedStore.rename(dialog.path, name)
              requestStore.replaceSavedPath(dialog.path, next)
            })
          }}
        />
      )}
      {dialog?.kind === 'delete' && target && (
        <ConfirmDialog
          open
          title="Delete saved request"
          description={`“${target.saved?.name ?? target.path}” is deleted from the workspace folder. This cannot be undone.`}
          confirmLabel="Delete"
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null)
            void run('delete', async () => {
              await savedStore.remove(dialog.path)
              requestStore.replaceSavedPath(dialog.path, undefined)
            })
          }}
        />
      )}
      {dialog?.kind === 'relink' && target?.saved && (
        <RelinkDialog
          open
          operations={operationsByService[target.saved.service] ?? []}
          onCancel={() => setDialog(null)}
          onPick={(operation) => {
            setDialog(null)
            void run('re-link', () => savedStore.relink(dialog.path, operation))
          }}
        />
      )}
    </div>
  )
}
