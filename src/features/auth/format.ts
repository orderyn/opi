/** Time left on a token for display; a token without any expiry never counts down. */
export function expiryText(expiresAt: number, now: number): string {
  return expiresAt === Number.MAX_SAFE_INTEGER
    ? 'no expiry'
    : formatCountdown(expiresAt - now)
}

/** "4:12" for 252 000 ms; "expired" once it is over. */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return 'expired'
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}
