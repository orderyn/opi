import { useState } from 'react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { MethodBadge } from '#/features/specs/method-badge'
import type { ParsedOperation } from '#/lib/openapi/types'

/** Asks for a name: for a new saved request, or a rename. */
export function NameDialog({
  open,
  title,
  initial,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  initial: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: (name: string) => void
}) {
  const [name, setName] = useState(initial)
  const trimmed = name.trim()
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (trimmed) onConfirm(trimmed)
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Name"
            autoFocus
            onFocus={(e) => e.target.select()}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={!trimmed}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Picks the operation of the request's service that a saved request should belong to. */
export function RelinkDialog({
  open,
  operations,
  onCancel,
  onPick,
}: {
  open: boolean
  operations: ParsedOperation[]
  onCancel: () => void
  onPick: (operation: ParsedOperation) => void
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = operations.filter(
    (o) =>
      !q ||
      `${o.method} ${o.path} ${o.operationId ?? ''} ${o.summary ?? ''}`
        .toLowerCase()
        .includes(q),
  )
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-h-[80vh] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Re-link to operation</DialogTitle>
          <DialogDescription>
            Pick the operation this saved request should call now.
          </DialogDescription>
        </DialogHeader>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search path, summary, operationId"
          aria-label="Search operations"
          autoFocus
        />
        <ul className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
          {shown.map((operation) => (
            <li key={operation.key}>
              <button
                type="button"
                onClick={() => onPick(operation)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted"
              >
                <MethodBadge method={operation.method} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-xs">
                    {operation.path}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {operation.operationId ?? operation.summary}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {shown.length === 0 && (
            <li className="p-2 text-sm text-muted-foreground">
              No operation matches.
            </li>
          )}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
