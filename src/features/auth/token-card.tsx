import { cn } from '#/lib/utils'
import { expiryText } from './format'
import type { SessionToken } from './store'
import { useNow } from './use-now'

/** What the service put in a token (display only), and how long it has left. */
export function TokenCard({
  title,
  token,
}: {
  title: string
  token: SessionToken
}) {
  const now = useNow()
  const left = token.expiresAt - now
  const claims = token.claims
  const unlimited = token.expiresAt === Number.MAX_SAFE_INTEGER

  const rows: [string, string][] = []
  if (claims?.sub) rows.push(['sub', claims.sub])
  if (claims && claims.aud.length > 0) rows.push(['aud', claims.aud.join(', ')])
  if (claims && claims.roles.length > 0)
    rows.push(['roles', claims.roles.join(', ')])

  return (
    <div className="flex flex-col gap-2 rounded-2xl border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">{title}</h4>
        <span
          className={cn(
            'rounded-full px-3 py-0.5 text-xs font-medium tabular-nums',
            left <= 30_000
              ? 'bg-warning-soft text-warning'
              : 'bg-success-soft text-success',
          )}
        >
          {unlimited
            ? 'no expiry'
            : `expires in ${expiryText(token.expiresAt, now)}`}
        </span>
      </div>
      {rows.length > 0 && (
        <dl className="grid grid-cols-[4rem_1fr] gap-x-3 gap-y-1 text-xs">
          {rows.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="font-mono text-muted-foreground">{name}</dt>
              <dd className="font-mono break-all">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {claims && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            All claims
          </summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded-xl bg-muted p-2 font-mono text-[11px]">
            {JSON.stringify(claims.all, null, 2)}
          </pre>
        </details>
      )}
      {!claims && (
        <p className="text-xs text-muted-foreground">
          The token is not a JWT, so there is nothing to show.
        </p>
      )}
    </div>
  )
}
