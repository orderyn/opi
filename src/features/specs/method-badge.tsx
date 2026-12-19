import { cn } from '#/lib/utils'

const COLORS: Record<string, string> = {
  GET: 'bg-success-soft text-success',
  POST: 'bg-info-soft text-info',
  PUT: 'bg-warning-soft text-warning',
  PATCH: 'bg-warning-soft text-warning',
  DELETE: 'bg-destructive/10 text-destructive',
}

export function MethodBadge({ method }: { method: string }) {
  return (
    <span
      className={cn(
        'inline-block w-14 shrink-0 rounded-md px-1 py-0.5 text-center font-mono text-[10px] font-semibold',
        COLORS[method] ?? 'bg-muted text-muted-foreground',
      )}
    >
      {method}
    </span>
  )
}
