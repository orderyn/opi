import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import type { ParsedOperation } from '#/lib/openapi/types'
import { formatTime } from './format'
import { MethodBadge } from './method-badge'
import type { ChangeEvent } from './store'
import type { Selection } from './explorer'

function OperationList({
  title,
  operations,
  onOpen,
}: {
  title: string
  operations: ParsedOperation[]
  onOpen?: (operation: ParsedOperation) => void
}) {
  if (operations.length === 0) return null
  return (
    <div>
      <h4 className="mb-1 text-xs font-semibold text-muted-foreground uppercase">
        {title} ({operations.length})
      </h4>
      <ul className="flex flex-col gap-0.5">
        {operations.map((operation) => (
          <li key={operation.key}>
            {onOpen ? (
              <button
                type="button"
                onClick={() => onOpen(operation)}
                className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-muted"
              >
                <MethodBadge method={operation.method} />
                <span className="truncate font-mono text-xs">
                  {operation.path}
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2 px-1.5 py-1 line-through opacity-70">
                <MethodBadge method={operation.method} />
                <span className="truncate font-mono text-xs">
                  {operation.path}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Everything that appeared, changed or disappeared in the specs since Opi started, newest first. */
export function ChangesDialog({
  open,
  onOpenChange,
  changes,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  changes: ChangeEvent[]
  onSelect: (selection: Selection) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Spec changes</DialogTitle>
          <DialogDescription>
            Since Opi started, newest first.
          </DialogDescription>
        </DialogHeader>
        {changes.length === 0 && (
          <p className="text-sm text-muted-foreground">No changes yet.</p>
        )}
        {changes.map((change) => {
          const openOperation = (operation: ParsedOperation) => {
            onSelect({
              serviceId: change.serviceId,
              operationKey: operation.key,
            })
            onOpenChange(false)
          }
          return (
            <section
              key={change.id}
              className="flex flex-col gap-3 border-t pt-3"
            >
              <h3 className="text-sm font-semibold">
                {change.serviceName}{' '}
                <span className="font-normal text-muted-foreground">
                  {formatTime(change.at)}
                </span>
              </h3>
              <OperationList
                title="Added"
                operations={change.diff.added}
                onOpen={openOperation}
              />
              <OperationList
                title="Changed"
                operations={change.diff.changed}
                onOpen={openOperation}
              />
              <OperationList title="Removed" operations={change.diff.removed} />
            </section>
          )
        })}
      </DialogContent>
    </Dialog>
  )
}
