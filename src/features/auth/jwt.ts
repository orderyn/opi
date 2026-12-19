export interface JwtClaims {
  sub?: string
  aud: string[]
  /** Seconds since the epoch, as in the token. */
  exp?: number
  iat?: number
  roles: string[]
  /** Every claim, for the "all claims" view. */
  all: Record<string, unknown>
}

function decodeBase64Url(part: string): string {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/')
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value))
    return value.filter((v): v is string => typeof v === 'string')
  return []
}

/**
 * Reads the payload of a JWT for display. The signature is not checked: Opi only shows what the
 * service put in the token, the service is the one that verifies it.
 */
export function decodeJwt(token: string): JwtClaims | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload: unknown = JSON.parse(decodeBase64Url(parts[1]))
    if (
      typeof payload !== 'object' ||
      payload === null ||
      Array.isArray(payload)
    )
      return null
    const all = payload as Record<string, unknown>
    const num = (v: unknown) => (typeof v === 'number' ? v : undefined)
    return {
      sub: typeof all.sub === 'string' ? all.sub : undefined,
      aud: strings(all.aud),
      exp: num(all.exp),
      iat: num(all.iat),
      roles: [
        ...strings(all.roles),
        ...strings(all.authorities),
        ...strings(all.scope).flatMap((s) => s.split(' ')),
      ],
      all,
    }
  } catch {
    return null
  }
}
