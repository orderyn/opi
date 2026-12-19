import { Link2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { MethodBadge } from '#/features/specs/method-badge'
import type { SavedRequest } from './model'

/** A saved request that no operation of the live spec matches any more: what it holds, and how to fix it. */
export function OrphanView({
  saved,
  specAvailable,
  onRelink,
}: {
  saved: SavedRequest
  specAvailable: boolean
  onRelink: () => void
}) {
  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-6">
      <div>
        <h2 className="font-heading text-lg font-semibold">{saved.name}</h2>
        <p className="mt-1 text-sm text-destructive">
          {specAvailable
            ? 'No operation in the live spec matches this request any more.'
            : 'The spec of this service is not loaded, so the request cannot be matched yet.'}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <MethodBadge method={saved.operation.method} />
        <code className="font-mono text-sm">{saved.operation.path}</code>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Service</dt>
        <dd>{saved.service}</dd>
        <dt className="text-muted-foreground">operationId</dt>
        <dd className="font-mono">{saved.operation.operationId ?? '(none)'}</dd>
        <dt className="text-muted-foreground">Token</dt>
        <dd>{saved.auth}</dd>
      </dl>
      {saved.body && (
        <pre className="max-h-64 overflow-auto rounded-2xl border bg-card p-3 font-mono text-xs">
          {saved.body}
        </pre>
      )}
      {specAvailable && (
        <div>
          <Button onClick={onRelink}>
            <Link2 /> Re-link to operation…
          </Button>
        </div>
      )}
    </div>
  )
}
